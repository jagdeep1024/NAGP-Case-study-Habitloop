import { join } from 'node:path';
import { CfnOutput, Duration, RemovalPolicy, SecretValue, Stack, Tags, type StackProps } from 'aws-cdk-lib';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as apigateway from 'aws-cdk-lib/aws-apigatewayv2';
import * as apiIntegrations from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as destinations from 'aws-cdk-lib/aws-lambda-destinations';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import * as sm from 'aws-cdk-lib/aws-secretsmanager';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import type { Construct } from 'constructs';

export type Config = {
  stage: string;
  deliveryMode: 'cloudfront' | 'apigateway';
  domain: string;
  originDomain?: string;
  originSecretArn?: string;
  demo: boolean;
  prefixList?: string;
  imageTag: string;
  webAclArn?: string;
  simulate: boolean;
  azs: string[];
};
const services = [
  'user',
  'activity',
  'challenge',
  'integration',
  'analytics',
  'recommendation',
] as const;
type Service = (typeof services)[number];
const schema: Record<Service, string> = {
  user: 'identity',
  activity: 'activity',
  challenge: 'challenge',
  integration: 'integration',
  analytics: 'analytics',
  recommendation: 'recommendation',
};
const namespace = 'habitloop.internal';
const privateApps = { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS };

export class Delivery extends Stack {
  constructor(scope: Construct, id: string, props: StackProps, config: Config) {
    super(scope, id, props);
    Tags.of(this).add('Project', 'HabitLoop');
    const bucket = new s3.Bucket(this, 'Static', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      encryption: s3.BucketEncryption.S3_MANAGED,
      versioned: true,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });
    if (config.deliveryMode === 'apigateway') {
      const assetReader = new lambda.Function(this, 'AssetReader', {
        runtime: lambda.Runtime.NODEJS_24_X,
        architecture: lambda.Architecture.ARM_64,
        handler: 'index.handler',
        memorySize: 256,
        timeout: Duration.seconds(15),
        environment: { BUCKET: bucket.bucketName },
        logGroup: new logs.LogGroup(this, 'AssetReaderLogs', {
          retention: logs.RetentionDays.ONE_WEEK, removalPolicy: RemovalPolicy.DESTROY,
        }),
        code: lambda.Code.fromInline(`
const { S3Client, GetObjectCommand } = require('@aws-sdk/client-s3');
const s3 = new S3Client({});
exports.handler = async (event) => {
  const path = event.rawPath;
  const key = path === '/review' ? 'index.html' : path?.slice(1);
  if (!key || !(key === 'index.html' || key.startsWith('_app/immutable/') || key.startsWith('assets/'))) {
    return { statusCode: 404, body: 'Not found' };
  }
  try {
    const object = await s3.send(new GetObjectCommand({ Bucket: process.env.BUCKET, Key: key }));
    const content = await object.Body.transformToByteArray();
    return {
      statusCode: 200,
      headers: {
        'content-type': object.ContentType || 'application/octet-stream',
        'cache-control': object.CacheControl || 'no-cache',
        'x-content-type-options': 'nosniff',
        ...(object.ContentEncoding ? { 'content-encoding': object.ContentEncoding } : {}),
      },
      isBase64Encoded: true,
      body: Buffer.from(content).toString('base64'),
    };
  } catch (error) {
    if (error.name === 'NoSuchKey' || error.name === 'AccessDenied') return { statusCode: 404, body: 'Not found' };
    console.error('Asset retrieval failed', error.name);
    return { statusCode: 502, body: 'Asset unavailable' };
  }
};`),
      });
      for (const key of ['index.html', '_app/immutable/*', 'assets/*']) bucket.grantRead(assetReader, key);
      const api = new apigateway.HttpApi(this, 'PublicApi', {
        apiName: `HabitLoop-${config.stage}`,
        description: 'HTTPS ingress and S3-hosted frontend assets',
        createDefaultStage: true,
      });
      const accessLogs = new logs.LogGroup(this, 'IngressAccessLogs', {
        retention: logs.RetentionDays.ONE_WEEK, removalPolicy: RemovalPolicy.DESTROY,
      });
      const stage = api.defaultStage!.node.defaultChild as apigateway.CfnStage;
      stage.accessLogSettings = {
        destinationArn: accessLogs.logGroupArn,
        format: JSON.stringify({
          requestId: '$context.requestId',
          route: '$context.routeKey',
          status: '$context.status',
          integrationStatus: '$context.integration.status',
          latency: '$context.responseLatency',
          integrationError: '$context.integrationErrorMessage',
        }),
      };
      const integration = new apiIntegrations.HttpLambdaIntegration('StaticAssets', assetReader);
      for (const path of ['/_app/immutable/{proxy+}', '/assets/{proxy+}', '/review']) {
        api.addRoutes({ path, methods: [apigateway.HttpMethod.GET], integration });
      }
      new s3deploy.BucketDeployment(this, 'Maintenance', {
        sources: [s3deploy.Source.data('index.html', '<!doctype html><html lang="en"><meta charset="utf-8"><title>HabitLoop</title><h1>HabitLoop</h1><p>Preparing the demonstration.</p></html>')],
        destinationBucket: bucket,
        prune: false,
        retainOnDelete: false,
      });
      new CfnOutput(this, 'ApplicationUrl', { value: api.apiEndpoint });
      new CfnOutput(this, 'StaticBucket', { value: bucket.bucketName });
      new CfnOutput(this, 'ApiId', { value: api.apiId });
      return;
    }
    const staticOrigin = origins.S3BucketOrigin.withOriginAccessControl(bucket);
    const dynamic = config.originDomain && config.originSecretArn
      ? new origins.HttpOrigin(config.originDomain, {
          protocolPolicy: cloudfront.OriginProtocolPolicy.HTTP_ONLY,
          customHeaders: { 'x-habitloop-origin': SecretValue.secretsManager(config.originSecretArn).unsafeUnwrap() },
        })
      : undefined;
    const distribution = new cloudfront.Distribution(this, 'PublicSite', {
      webAclId: config.webAclArn,
      defaultRootObject: dynamic ? undefined : 'index.html',
      defaultBehavior: {
        origin: dynamic ?? staticOrigin,
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        ...(dynamic ? {
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
        } : { cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED }),
      },
      additionalBehaviors: {
        '/_app/immutable/*': {
          origin: staticOrigin,
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        },
        '/assets/*': {
          origin: staticOrigin,
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        },
      },
    });
    new s3deploy.BucketDeployment(this, 'Maintenance', {
      sources: [s3deploy.Source.data('index.html', '<!doctype html><html lang="en"><meta charset="utf-8"><title>HabitLoop</title><h1>HabitLoop</h1><p>Preparing the demonstration.</p></html>')],
      destinationBucket: bucket,
      prune: false,
      retainOnDelete: false,
    });
    new CfnOutput(this, 'ApplicationUrl', { value: 'https://' + distribution.distributionDomainName });
    new CfnOutput(this, 'StaticBucket', { value: bucket.bucketName });
    new CfnOutput(this, 'DistributionId', { value: distribution.distributionId });
  }
}

export class Foundation extends Stack {
  readonly vpc: ec2.Vpc;
  readonly appSg: ec2.SecurityGroup;
  readonly cluster: ecs.Cluster;
  readonly db: rds.DatabaseInstance;
  readonly repo: ecr.Repository;
  readonly table: dynamodb.Table;
  readonly bus: events.EventBus;
  readonly activityQueue: sqs.Queue;
  readonly analyticsQueue: sqs.Queue;
  readonly listener: elbv2.ApplicationListener;
  readonly alb: elbv2.ApplicationLoadBalancer;
  readonly headers?: sm.Secret;
  readonly apiVpcLinkSg?: ec2.SecurityGroup;
  readonly passwords: Record<Service, sm.Secret>;
  readonly privateToken: sm.Secret;
  readonly signer: sm.Secret;
  readonly deviceKey: sm.Secret;
  readonly userPool: cognito.UserPool;
  readonly client: cognito.UserPoolClient;
  readonly oauthUrl: string;

  constructor(
    scope: Construct,
    id: string,
    props: StackProps,
    readonly config: Config,
  ) {
    super(scope, id, props);
    Tags.of(this).add('Project', 'HabitLoop');
    this.vpc = new ec2.Vpc(this, 'Network', {
      availabilityZones: config.azs,
      natGateways: config.demo ? 1 : config.azs.length,
      subnetConfiguration: [
        { name: 'Public', subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
        { name: 'Application', subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS, cidrMask: 24 },
        { name: 'Data', subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 },
      ],
    });
    this.appSg = new ec2.SecurityGroup(this, 'ApplicationSecurityGroup', { vpc: this.vpc });
    this.appSg.addIngressRule(this.appSg, ec2.Port.tcp(8080), 'Private service APIs');
    this.db = new rds.DatabaseInstance(this, 'Database', {
      vpc: this.vpc,
      engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_17 }),
      databaseName: 'habitloop',
      credentials: rds.Credentials.fromGeneratedSecret('habitloop_admin'),
      multiAz: !config.demo,
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.T4G, config.demo ? ec2.InstanceSize.MICRO : ec2.InstanceSize.SMALL),
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      publiclyAccessible: false,
      storageEncrypted: true,
      allocatedStorage: 20,
      backupRetention: Duration.days(config.demo ? 0 : 7),
      deletionProtection: !config.demo,
      removalPolicy: config.demo ? RemovalPolicy.DESTROY : RemovalPolicy.SNAPSHOT,
    });
    this.db.connections.allowDefaultPortFrom(this.appSg);
    const dataAcl = new ec2.NetworkAcl(this, 'DataBoundary', {
      vpc: this.vpc,
      subnetSelection: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
    });
    for (const [index, subnet] of this.vpc.privateSubnets.entries()) {
      dataAcl.addEntry(`AppDatabase${index}`, {
        ruleNumber: 100 + index, cidr: ec2.AclCidr.ipv4(subnet.ipv4CidrBlock),
        traffic: ec2.AclTraffic.tcpPort(5432), direction: ec2.TrafficDirection.INGRESS,
      });
      dataAcl.addEntry(`AppReturn${index}`, {
        ruleNumber: 100 + index, cidr: ec2.AclCidr.ipv4(subnet.ipv4CidrBlock),
        traffic: ec2.AclTraffic.tcpPortRange(1024, 65535), direction: ec2.TrafficDirection.EGRESS,
      });
    }
    for (const [index, subnet] of this.vpc.isolatedSubnets.entries()) {
      for (const direction of [ec2.TrafficDirection.INGRESS, ec2.TrafficDirection.EGRESS])
        dataAcl.addEntry(`DatabasePeer${index}${direction}`, {
          ruleNumber: 200 + index, cidr: ec2.AclCidr.ipv4(subnet.ipv4CidrBlock),
          traffic: ec2.AclTraffic.allTraffic(), direction,
        });
    }
    this.cluster = new ecs.Cluster(this, 'Cluster', {
      vpc: this.vpc,
      defaultCloudMapNamespace: { name: namespace },
    });
    this.repo = new ecr.Repository(this, 'Images', {
      imageScanOnPush: true,
      imageTagMutability: ecr.TagMutability.IMMUTABLE,
      removalPolicy: config.demo ? RemovalPolicy.DESTROY : RemovalPolicy.RETAIN,
      emptyOnDelete: config.demo,
    });
    this.table = new dynamodb.Table(this, 'Projections', {
      partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'sk', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: !config.demo },
      removalPolicy: config.demo ? RemovalPolicy.DESTROY : RemovalPolicy.RETAIN,
    });
    this.bus = new events.EventBus(this, 'ActivityEvents');
    this.activityQueue = this.queue('Activity');
    this.analyticsQueue = this.queue('Analytics');

    const targetFailures = new sqs.Queue(this, 'EventDeliveryFailures', {
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      retentionPeriod: Duration.days(14),
    });
    for (const [name, types, queue] of [
      ['Activity', ['PartnerActivityNormalized.v1'], this.activityQueue],
      [
        'Analytics',
        ['ActivityRecorded.v1', 'ActivityCorrected.v1', 'OccurrenceMissed.v1', 'HabitChanged.v1', 'ChallengeMembershipChanged.v1'],
        this.analyticsQueue,
      ],
    ] as const) {
      const rule = new events.Rule(this, `${name}Routing`, {
        eventBus: this.bus,
        eventPattern: { source: ['habitloop'], detailType: [...types] },
      });
      rule.addTarget(
        new targets.SqsQueue(queue, {
          deadLetterQueue: targetFailures,
          retryAttempts: 10,
          maxEventAge: Duration.hours(2),
        }),
      );
    }
    this.alarmOnFailures('EventDeliveryFailuresAlarm', targetFailures);
    this.privateToken = new sm.Secret(this, 'InternalApiKey', {
      generateSecretString: { passwordLength: 48, excludePunctuation: true },
    });
    this.signer = new sm.Secret(this, 'SessionTokenSigner', {
      generateSecretString: { passwordLength: 48, excludePunctuation: true },
    });
    this.deviceKey = new sm.Secret(this, 'DeviceWebhookKey', {
      generateSecretString: { passwordLength: 48, excludePunctuation: true },
    });
    if (config.deliveryMode === 'cloudfront')
      this.headers = new sm.Secret(this, 'OriginGuard', {
        generateSecretString: { passwordLength: 48, excludePunctuation: true },
      });
    this.passwords = Object.fromEntries(
      services.map((service) => [
        service,
        new sm.Secret(this, `${service}DatabasePassword`, {
          generateSecretString: { passwordLength: 40, excludePunctuation: true },
        }),
      ]),
    ) as Record<Service, sm.Secret>;

    const internetSg = new ec2.SecurityGroup(this, 'OriginSecurityGroup', { vpc: this.vpc });
    if (config.deliveryMode === 'apigateway') {
      new CfnOutput(this, 'ApiOriginSecurityGroupId', {
        value: internetSg.securityGroupId,
        exportName: `${this.stackName}:ApiOriginSecurityGroupId`,
      });
      const linkSg = new ec2.SecurityGroup(this, 'ApiVpcLinkSecurityGroup', { vpc: this.vpc });
      internetSg.addIngressRule(linkSg, ec2.Port.tcp(80), 'API Gateway VPC link');
      this.apiVpcLinkSg = linkSg;
    } else {
      internetSg.addIngressRule(
        ec2.Peer.prefixList(config.prefixList!), ec2.Port.tcp(80), 'CloudFront origin-facing network',
      );
    }
    this.appSg.addIngressRule(internetSg, ec2.Port.tcp(8080), 'ALB application requests');
    this.appSg.addIngressRule(internetSg, ec2.Port.tcp(3000), 'ALB web requests');
    const alb = new elbv2.ApplicationLoadBalancer(this, 'OriginLoadBalancer', {
      vpc: this.vpc,
      internetFacing: true,
      securityGroup: internetSg,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
    });
    if (config.deliveryMode === 'apigateway')
      new CfnOutput(this, 'LegacyOriginAlbFullName', {
        value: alb.loadBalancerFullName,
        exportName: `${this.stackName}:ExportsOutputFnGetAttOriginLoadBalancer5AB61415LoadBalancerFullNameC8CFCFB0`,
      });
    this.alb = alb;
    this.listener = alb.addListener('HttpOrigin', {
      port: 80,
      open: false,
      defaultAction: elbv2.ListenerAction.fixedResponse(403, {
        contentType: 'text/plain',
        messageBody: 'Forbidden',
      }),
    });

    this.userPool = new cognito.UserPool(this, 'Users', {
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      autoVerify: { email: true },
      standardAttributes: { email: { required: true, mutable: true } },
      removalPolicy: config.demo ? RemovalPolicy.DESTROY : RemovalPolicy.RETAIN,
    });
    this.client = this.userPool.addClient('Browser', {
      oAuth: {
        flows: { authorizationCodeGrant: true },
        callbackUrls: [`https://${config.domain}/auth/callback`],
        scopes: [cognito.OAuthScope.OPENID, cognito.OAuthScope.EMAIL, cognito.OAuthScope.PROFILE],
      },
    });
    this.oauthUrl = this.userPool
      .addDomain('HostedSignIn', {
        cognitoDomain: { domainPrefix: `habitloop-${config.stage}-${this.account}` },
      })
      .baseUrl();
    new CfnOutput(this, 'Repository', { value: this.repo.repositoryUri });
    new CfnOutput(this, 'OriginDomain', { value: alb.loadBalancerDnsName });
    if (this.headers) new CfnOutput(this, 'OriginSecretArn', { value: this.headers.secretArn });
    new CfnOutput(this, 'ApplicationUrl', { value: `https://${config.domain}` });
  }

  queue(name: string) {
    const failed = new sqs.Queue(this, `${name}Failed`, {
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      retentionPeriod: Duration.days(14),
    });
    this.alarmOnFailures(`${name}FailuresAlarm`, failed);
    const queue = new sqs.Queue(this, `${name}Queue`, {
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      visibilityTimeout: Duration.seconds(60),
      deadLetterQueue: { queue: failed, maxReceiveCount: 5 },
    });
    new cloudwatch.Alarm(this, `${name}Age`, {
      metric: queue.metricApproximateAgeOfOldestMessage({ period: Duration.minutes(1) }),
      threshold: 30,
      evaluationPeriods: 2,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    new cloudwatch.Alarm(this, `${name}Depth`, {
      metric: queue.metricApproximateNumberOfMessagesVisible(),
      threshold: 100, evaluationPeriods: 2,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    return queue;
  }
  alarmOnFailures(name: string, queue: sqs.Queue) {
    new cloudwatch.Alarm(this, name, {
      metric: queue.metricApproximateNumberOfMessagesVisible(),
      threshold: 1,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
  }
  appEnvironment(): Record<string, string> {
    const urls = Object.fromEntries(
      services.map((service) => [`${service.toUpperCase()}_URL`, `http://${service}.${namespace}:8080`]),
    );
    return {
      ...urls,
      HABITLOOP_MODE: 'aws',
      PGHOST: this.db.dbInstanceEndpointAddress,
      PGDATABASE: 'habitloop',
      NODE_EXTRA_CA_CERTS: '/app/rds-ca.pem',
      PUBLIC_ORIGIN: `https://${this.config.domain}`,
      COGNITO_ISSUER: this.userPool.userPoolProviderUrl,
      COGNITO_DOMAIN: this.oauthUrl,
      COGNITO_CLIENT_ID: this.client.userPoolClientId,
      ENABLE_SIMULATED_PROVIDER: String(this.config.simulate),
    };
  }
  buildTask(scope: Construct, name: string, memory = 512) {
    return new ecs.FargateTaskDefinition(scope, name, {
      cpu: 256,
      memoryLimitMiB: memory,
      runtimePlatform: {
        cpuArchitecture: ecs.CpuArchitecture.ARM64,
        operatingSystemFamily: ecs.OperatingSystemFamily.LINUX,
      },
    });
  }
  logging(scope: Construct, name: string) {
    return ecs.LogDrivers.awsLogs({
      streamPrefix: name,
      logGroup: new logs.LogGroup(scope, `${name}Logs`, { retention: logs.RetentionDays.ONE_MONTH, removalPolicy: this.config.demo ? RemovalPolicy.DESTROY : RemovalPolicy.RETAIN }),
    });
  }
  credentialSet(service: Service) {
    return {
      PGPASSWORD: ecs.Secret.fromSecretsManager(this.passwords[service]),
      INTERNAL_KEY: ecs.Secret.fromSecretsManager(this.privateToken),
      ...(service === 'user'
        ? { TOKEN_KEY: ecs.Secret.fromSecretsManager(this.signer) }
        : {}),
      ...(service === 'integration'
        ? { WEBHOOK_KEY: ecs.Secret.fromSecretsManager(this.deviceKey) }
        : {}),
    };
  }
}

export class Migration extends Stack {
  constructor(scope: Construct, id: string, props: StackProps, f: Foundation) {
    super(scope, id, props);
    Tags.of(this).add('Project', 'HabitLoop');
    const task = f.buildTask(this, 'Migration');
    const secrets = Object.fromEntries(
      services.map((service) => [
        `DB_PASS_${schema[service].toUpperCase()}`,
        ecs.Secret.fromSecretsManager(f.passwords[service]),
      ]),
    );
    task.addContainer('setup', {
      image: ecs.ContainerImage.fromEcrRepository(f.repo, f.config.imageTag),
      command: ['node', 'backend/dist/setup.js'],
      environment: { ...f.appEnvironment(), PGUSER: 'habitloop_admin' },
      secrets: { ...secrets, PGPASSWORD: ecs.Secret.fromSecretsManager(f.db.secret!, 'password') },
      logging: f.logging(this, 'Migration'),
    });
    const demo = f.config.demo ? f.buildTask(this, 'SyntheticHistory') : undefined;
    demo?.addContainer('history', {
      image: ecs.ContainerImage.fromEcrRepository(f.repo, f.config.imageTag),
      command: ['node', 'backend/dist/demo-history.js'],
      environment: { ...f.appEnvironment(), PGUSER: 'habitloop_admin', DEMO_STAGE: f.config.stage, DEMO_HISTORY_ENABLED: 'true' },
      secrets: { PGPASSWORD: ecs.Secret.fromSecretsManager(f.db.secret!, 'password') },
      logging: f.logging(this, 'SyntheticHistory'),
    });
    for (const [name, value] of Object.entries({
      ...(demo ? { HistoryTask: demo.taskDefinitionArn } : {}),
      MigrationTask: task.taskDefinitionArn,
      Cluster: f.cluster.clusterArn,
      ApplicationSubnets: f.vpc.selectSubnets(privateApps).subnetIds.join(','),
      ApplicationSecurityGroup: f.appSg.securityGroupId,
    })) {
      new CfnOutput(this, name, { value });
    }
  }
}

export class Workloads extends Stack {
  constructor(scope: Construct, id: string, props: StackProps, f: Foundation, lambdaDirectory: string) {
    super(scope, id, props);
    Tags.of(this).add('Project', 'HabitLoop');
    const image = ecs.ContainerImage.fromEcrRepository(f.repo, f.config.imageTag);
    // HTTP API VPC links use private addresses. Keep the original public-subnet
    // listener available while routing the regional profile to an internal ALB.
    const apiOrigin = f.config.deliveryMode === 'apigateway'
      ? new elbv2.ApplicationLoadBalancer(this, 'ApiPrivateOrigin', {
          vpc: f.vpc,
          internetFacing: false,
          securityGroup: f.alb.connections.securityGroups[0],
          vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
        })
      : undefined;
    const apiListener = apiOrigin?.addListener('HttpOrigin', {
      port: 80,
      open: false,
      defaultAction: elbv2.ListenerAction.fixedResponse(403, {
        contentType: 'text/plain',
        messageBody: 'Forbidden',
      }),
    });
    const observedAlb = apiOrigin ?? f.alb;
    new cloudwatch.Alarm(this, 'ActiveOriginTarget5xxAlarm', {
      metric: observedAlb.metrics.httpCodeTarget(elbv2.HttpCodeTarget.TARGET_5XX_COUNT, {
        period: Duration.minutes(1), statistic: 'Sum',
      }),
      threshold: 5,
      evaluationPeriods: 2,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    new cloudwatch.Alarm(this, 'ActiveOriginLatencyAlarm', {
      metric: observedAlb.metrics.targetResponseTime({ statistic: 'p95', period: Duration.minutes(1) }),
      threshold: 2,
      evaluationPeriods: 3,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    const dashboard = new cloudwatch.Dashboard(this, 'Operations', {
      dashboardName: `HabitLoop-${f.config.stage}`,
    });
    dashboard.addWidgets(new cloudwatch.GraphWidget({
      title: 'Origin requests and latency',
      left: [observedAlb.metrics.requestCount(), observedAlb.metrics.httpCodeTarget(elbv2.HttpCodeTarget.TARGET_5XX_COUNT)],
      right: [observedAlb.metrics.targetResponseTime({ statistic: 'p95' })],
    }), new cloudwatch.GraphWidget({
      title: 'Queue depth and age',
      left: [f.activityQueue.metricApproximateNumberOfMessagesVisible(), f.analyticsQueue.metricApproximateNumberOfMessagesVisible()],
      right: [f.activityQueue.metricApproximateAgeOfOldestMessage(), f.analyticsQueue.metricApproximateAgeOfOldestMessage()],
    }));
    for (const service of services) {
      const task = f.buildTask(this, service);
      const group = new logs.LogGroup(this, `${service}Logs`, {
        retention: logs.RetentionDays.ONE_MONTH,
        removalPolicy: f.config.demo ? RemovalPolicy.DESTROY : RemovalPolicy.RETAIN,
      });
      const env = { ...f.appEnvironment(), SERVICE: service, PGUSER: `habitloop_${schema[service]}` };
      task.addContainer(service, {
        image,
        environment: {
          ...env,
          ...(['activity', 'challenge', 'integration'].includes(service)
            ? { EVENT_BUS_NAME: f.bus.eventBusName }
            : {}),
          ...(service === 'activity' ? { ACTIVITY_QUEUE_URL: f.activityQueue.queueUrl } : {}),
          ...(service === 'analytics'
            ? { ANALYTICS_QUEUE_URL: f.analyticsQueue.queueUrl, ANALYTICS_TABLE: f.table.tableName }
            : {}),
        },
        secrets: f.credentialSet(service),
        logging: ecs.LogDrivers.awsLogs({ streamPrefix: service, logGroup: group }),
        portMappings: [{ containerPort: 8080 }],
        healthCheck: {
          command: [
            'CMD',
            'node',
            '-e',
            "fetch('http://127.0.0.1:8080/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))",
          ],
          startPeriod: Duration.seconds(25),
          interval: Duration.seconds(15),
          retries: 4,
          timeout: Duration.seconds(4),
        },
      });
      if (['activity', 'challenge', 'integration'].includes(service))
        f.bus.grantPutEventsTo(task.taskRole);
      if (service === 'activity') f.activityQueue.grantConsumeMessages(task.taskRole);
      if (service === 'analytics') {
        f.analyticsQueue.grantConsumeMessages(task.taskRole);
        f.table.grantReadWriteData(task.taskRole);
      }
      const app = new ecs.FargateService(this, `${service}Fleet`, {
        cluster: f.cluster,
        taskDefinition: task,
        desiredCount: f.config.demo ? 1 : 2,
        minHealthyPercent: 100,
        maxHealthyPercent: 200,
        securityGroups: [f.appSg],
        vpcSubnets: privateApps,
        cloudMapOptions: { name: service },
        circuitBreaker: { rollback: true },
      });
      {
        for (const [label, pattern] of [['AuthRejected', '{ $.event = "auth-rejected" }'], ['ApiFailed', '{ $.level = 50 }']]) {
          const metric = new logs.MetricFilter(this, `${service}${label}`, {
            logGroup: group,
            filterPattern: logs.FilterPattern.literal(pattern),
            metricNamespace: `HabitLoop/${f.config.stage}`,
            metricName: `${service}-${label}`,
            metricValue: '1',
          }).metric({ statistic: 'Sum', period: Duration.minutes(5) });
          new cloudwatch.Alarm(this, `${service}${label}Alarm`, {
            metric, threshold: 5, evaluationPeriods: 1,
            treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
          });
        }
      }
      dashboard.addWidgets(new cloudwatch.GraphWidget({
        title: `${service} compute`,
        left: [app.metricCpuUtilization(), app.metricMemoryUtilization()],
      }));
      const scaling = app.autoScaleTaskCount({
        minCapacity: f.config.demo ? 1 : 2,
        maxCapacity: service === 'analytics' || service === 'activity' ? 6 : 4,
      });
      scaling.scaleOnCpuUtilization('Cpu', { targetUtilizationPercent: 60 });
      if (service === 'activity' || service === 'analytics') {
        const queue = service === 'activity' ? f.activityQueue : f.analyticsQueue;
        scaling.scaleOnMetric('QueueBacklog', {
          metric: queue.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(1) }),
          scalingSteps: [
            { upper: 1, change: -1 },
            { lower: 25, change: 1 },
            { lower: 100, change: 2 },
          ],
        });
      }
      if (service === 'integration') {
        this.route(f, 'Webhooks', app, 8080, 10, ['/webhooks/*']);
        if (apiListener) this.route(f, 'ApiWebhooks', app, 8080, 10, ['/webhooks/*'], apiListener);
      }
    }
    const web = f.buildTask(this, 'WebTask');
    web.addContainer('web', {
      image,
      command: ['node', 'web/build/index.js'],
      environment: {
        ...f.appEnvironment(),
        HOST: '0.0.0.0',
        PORT: '3000',
        ORIGIN: `https://${f.config.domain}`,
      },
      secrets: { INTERNAL_KEY: ecs.Secret.fromSecretsManager(f.privateToken) },
      logging: f.logging(this, 'Web'),
      portMappings: [{ containerPort: 3000 }],
    });
    const frontend = new ecs.FargateService(this, 'FrontendFleet', {
      cluster: f.cluster,
      taskDefinition: web,
      desiredCount: f.config.demo ? 1 : 2,
      minHealthyPercent: 100,
      maxHealthyPercent: 200,
      securityGroups: [f.appSg],
      vpcSubnets: privateApps,
      circuitBreaker: { rollback: true },
    });
    const taskEvents = new logs.LogGroup(this, 'TaskStateEvents', {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: f.config.demo ? RemovalPolicy.DESTROY : RemovalPolicy.RETAIN,
    });
    new events.Rule(this, 'TaskStateRouting', {
      eventPattern: { source: ['aws.ecs'], detailType: ['ECS Task State Change'], detail: { clusterArn: [f.cluster.clusterArn] } },
      targets: [new targets.CloudWatchLogGroup(taskEvents)],
    });
    const unexpectedStops = new logs.MetricFilter(this, 'UnexpectedTaskStops', {
      logGroup: taskEvents,
      filterPattern: logs.FilterPattern.literal(
        '{ ($.detail.lastStatus = "STOPPED") && ($.detail.group = %^service:.+%) && (($.detail.stopCode = "EssentialContainerExited") || ($.detail.stopCode = "TaskFailedToStart")) }',
      ),
      metricNamespace: `HabitLoop/${f.config.stage}`,
      metricName: 'UnexpectedEcsTaskStops',
      metricValue: '1',
    }).metric({ statistic: 'Sum', period: Duration.minutes(1) });
    new cloudwatch.Alarm(this, 'UnexpectedTaskStopAlarm', {
      metric: unexpectedStops,
      threshold: 1,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    dashboard.addWidgets(new cloudwatch.GraphWidget({
      title: 'Web compute', left: [frontend.metricCpuUtilization(), frontend.metricMemoryUtilization()],
    }));
    frontend
      .autoScaleTaskCount({ minCapacity: f.config.demo ? 1 : 2, maxCapacity: 5 })
      .scaleOnCpuUtilization('Cpu', { targetUtilizationPercent: 60 });
    this.route(f, 'Web', frontend, 3000, 20);
    if (apiListener) this.route(f, 'ApiWeb', frontend, 3000, 20, undefined, apiListener);
    if (f.config.deliveryMode === 'apigateway') {
      const api = apigateway.HttpApi.fromHttpApiAttributes(this, 'IngressApi', {
        httpApiId: f.config.domain.split('.')[0],
      });
      new cloudwatch.Alarm(this, 'HttpApi5xxAlarm', {
        metric: api.metricServerError({ period: Duration.minutes(1), statistic: 'Sum' }),
        threshold: 5,
        evaluationPeriods: 2,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      });
      new cloudwatch.Alarm(this, 'HttpApiLatencyAlarm', {
        metric: api.metricLatency({ period: Duration.minutes(1), statistic: 'p95' }),
        threshold: 3000,
        evaluationPeriods: 3,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      });
      const link = new apigateway.VpcLink(this, 'ApiVpcLink', {
        vpc: f.vpc, subnets: privateApps, securityGroups: [f.apiVpcLinkSg!],
      });
      new apigateway.HttpRoute(this, 'DynamicRoute', {
        httpApi: api,
        routeKey: apigateway.HttpRouteKey.DEFAULT,
        integration: new apiIntegrations.HttpAlbIntegration('PrivateAlb', apiListener!, {
          vpcLink: link,
          method: apigateway.HttpMethod.ANY,
          parameterMapping: new apigateway.ParameterMapping().overwritePath(
            apigateway.MappingValue.requestPath(),
          ),
        }),
      });
    }

    const failure = new sqs.Queue(this, 'NormalizationFailures', {
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      retentionPeriod: Duration.days(14),
    });
    const deliveryFailure = new sqs.Queue(this, 'NormalizationDeliveryFailures', {
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      retentionPeriod: Duration.days(14),
    });
    const fn = new lambda.Function(this, 'Normalizer', {
      runtime: lambda.Runtime.NODEJS_24_X,
      architecture: lambda.Architecture.ARM_64,
      handler: 'index.handler',
      code: lambda.Code.fromAsset(join(lambdaDirectory)),
      memorySize: 512,
      timeout: Duration.seconds(30),
      reservedConcurrentExecutions: f.config.demo ? undefined : 8,
      vpc: f.vpc,
      vpcSubnets: privateApps,
      securityGroups: [f.appSg],
      logGroup: new logs.LogGroup(this, 'NormalizationLogs', {
        retention: logs.RetentionDays.ONE_MONTH,
        removalPolicy: f.config.demo ? RemovalPolicy.DESTROY : RemovalPolicy.RETAIN,
      }),
      environment: {
        ...f.appEnvironment(),
        NODE_EXTRA_CA_CERTS: '/var/runtime/ca-cert.pem',
        PGUSER: 'habitloop_integration',
        PG_SECRET_ARN: f.passwords.integration.secretArn,
      },
      onFailure: new destinations.SqsDestination(failure),
      retryAttempts: 2,
      maxEventAge: Duration.hours(2),
    });
    f.passwords.integration.grantRead(fn);
    const rule = new events.Rule(this, 'NormalizeArrivals', {
      eventBus: f.bus,
      eventPattern: { source: ['habitloop'], detailType: ['PartnerActivityReceived.v1'] },
    });
    rule.addTarget(
      new targets.LambdaFunction(fn, {
        deadLetterQueue: deliveryFailure,
        retryAttempts: 10,
        maxEventAge: Duration.hours(2),
      }),
    );
    for (const queue of [failure, deliveryFailure]) {
      new cloudwatch.Alarm(this, `Failure-${queue.node.id}`, {
        metric: queue.metricApproximateNumberOfMessagesVisible(),
        threshold: 1,
        evaluationPeriods: 1,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      });
    }
    new cloudwatch.Alarm(this, 'NormalizationErrorAlarm', {
      metric: fn.metricErrors(),
      threshold: 1,
      evaluationPeriods: 2,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    dashboard.addWidgets(new cloudwatch.GraphWidget({
      title: 'Normalization', left: [fn.metricInvocations(), fn.metricErrors(), fn.metricThrottles()],
    }));
  }

  route(
    f: Foundation,
    name: string,
    service: ecs.FargateService,
    port: number,
    priority: number,
    paths?: string[],
    listener = f.listener,
  ) {
    const target = new elbv2.ApplicationTargetGroup(this, `${name}Target`, {
      vpc: f.vpc,
      port,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targetType: elbv2.TargetType.IP,
      healthCheck: { path: '/health' },
    });
    service.attachToApplicationTargetGroup(target);
    const conditions = f.headers
      ? [elbv2.ListenerCondition.httpHeader('x-habitloop-origin', [f.headers.secretValue.unsafeUnwrap()])]
      : [];
    if (paths) conditions.push(elbv2.ListenerCondition.pathPatterns(paths));
    if (!conditions.length) conditions.push(elbv2.ListenerCondition.pathPatterns(['/*']));
    new elbv2.ApplicationListenerRule(this, `${name}Route`, {
      listener,
      priority,
      conditions,
      action: elbv2.ListenerAction.forward([target]),
    });
  }
}
