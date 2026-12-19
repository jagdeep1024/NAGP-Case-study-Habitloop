import { resolve } from 'node:path';
import { App, Tags } from 'aws-cdk-lib';
import { Delivery, Foundation, Migration, Workloads, type Config } from './stack.js';

const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} before preparing AWS infrastructure.`);
  return value;
};
const stage = required('AWS_STAGE'), account = required('HABITLOOP_AWS_ACCOUNT'), region = required('AWS_REGION');
const deliveryMode = process.env.AWS_DELIVERY_MODE ?? 'cloudfront';
if (deliveryMode !== 'cloudfront' && deliveryMode !== 'apigateway')
  throw new Error('Choose cloudfront or apigateway for AWS_DELIVERY_MODE.');
const config: Config = {
  stage,
  deliveryMode,
  domain: process.env.AWS_APP_DOMAIN || (deliveryMode === 'apigateway' ? `maintenance.execute-api.${region}.amazonaws.com` : 'maintenance.cloudfront.net'),
  originDomain: process.env.AWS_ORIGIN_DOMAIN || undefined,
  originSecretArn: process.env.AWS_ORIGIN_SECRET_ARN || undefined,
  prefixList: deliveryMode === 'cloudfront' ? required('AWS_CLOUDFRONT_PREFIX_LIST') : undefined,
  imageTag: required('AWS_IMAGE_TAG'),
  webAclArn: process.env.AWS_WEB_ACL_ARN || undefined,
  demo: stage === 'demo',
  simulate: process.env.AWS_ENABLE_SIMULATED_PROVIDER === 'true',
  azs: required('AWS_AVAILABILITY_ZONES').split(','),
};
if (!/^[a-z][a-z0-9-]{0,14}$/.test(stage) || !/^\d{12}$/.test(account))
  throw new Error('Choose a short stage and valid AWS account ID.');
if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(config.imageTag) || config.imageTag === 'latest')
  throw new Error('Choose an immutable release tag.');
if (new Set(config.azs).size !== 2 || config.azs.some((az) => !az.startsWith(region)))
  throw new Error('Choose two distinct Availability Zones in the deployment Region.');
if (deliveryMode === 'cloudfront' && !/^[a-z0-9-]+\.cloudfront\.net$/.test(config.domain))
  throw new Error('Use the generated CloudFront hostname.');
if (deliveryMode === 'apigateway' && !/^[a-z0-9]+\.execute-api\.[a-z0-9-]+\.amazonaws\.com$/.test(config.domain))
  throw new Error('Use the generated API Gateway hostname.');
if (!!config.originDomain !== !!config.originSecretArn)
  throw new Error('Set both dynamic origin DNS and guard secret ARN, or leave both unset.');
const app = new App({
  context: {
    '@aws-cdk/core:defaultCrossStackReferences': 'strong',
    [`availability-zones:account=${account}:region=${region}`]: config.azs,
  },
});
Tags.of(app).add('Environment', stage);
const props = { env: { account, region } };
const prefix = `HabitLoop-${stage}`;
new Delivery(app, `${prefix}-Delivery`, props, config);
const foundation = new Foundation(app, `${prefix}-Foundation`, props, config);
new Migration(app, `${prefix}-Migration`, props, foundation);
new Workloads(app, `${prefix}-Workloads`, props, foundation, resolve('infra/.lambda'));
