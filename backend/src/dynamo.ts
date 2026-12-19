import { DynamoDBClient, CreateTableCommand, waitUntilTableExists } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, type QueryCommandOutput } from '@aws-sdk/lib-dynamodb';

const endpoint = process.env.DYNAMODB_ENDPOINT;
export const table = process.env.ANALYTICS_TABLE ?? 'habitloop-analytics';
const client = new DynamoDBClient(
  endpoint
    ? {
        endpoint,
        region: 'us-east-1',
        credentials: {
          accessKeyId: 'local',
          secretAccessKey: 'local',
        },
      }
    : {},
);
const documents = DynamoDBDocumentClient.from(client, {
  marshallOptions: { removeUndefinedValues: true },
});
const keys = (tenant: string, member: string) => ({ pk: `TENANT#${tenant}`, sk: `MEMBER#${member}` });

export async function getSummary<T>(tenant: string, member: string) {
  const result = await documents.send(
    new GetCommand({ TableName: table, Key: keys(tenant, member), ConsistentRead: true }),
  );
  return result.Item?.summary as T | undefined;
}
export async function saveSummary(tenant: string, member: string, summary: object) {
  await documents.send(new PutCommand({ TableName: table, Item: { ...keys(tenant, member), summary } }));
}
const cohortKey = (tenant: string, challenge: string) => JSON.stringify(['challenge', tenant, challenge]);

export async function saveContribution(tenant: string, member: string, challenge: string, version: number, days: number) {
  try {
    await documents.send(new PutCommand({
      TableName: table,
      Item: { pk: cohortKey(tenant, challenge), sk: `MEMBER#${member}`, version, days },
      ConditionExpression: 'attribute_not_exists(#version) OR #version <= :version',
      ExpressionAttributeNames: { '#version': 'version' },
      ExpressionAttributeValues: { ':version': version },
    }));
  } catch (error) {
    if (!(error instanceof Error) || error.name !== 'ConditionalCheckFailedException') throw error;
  }
}

export async function cohortTotals(tenant: string, challenge: string) {
  let start: QueryCommandOutput['LastEvaluatedKey'];
  let completedParticipants = 0, completionDays = 0;
  do {
    const result = await documents.send(new QueryCommand({
      TableName: table,
      KeyConditionExpression: 'pk = :pk',
      ExpressionAttributeValues: { ':pk': cohortKey(tenant, challenge) },
      ConsistentRead: true,
      ExclusiveStartKey: start,
      ProjectionExpression: '#days',
      ExpressionAttributeNames: { '#days': 'days' },
    }));
    for (const item of result.Items ?? []) {
      completionDays += Number(item.days);
      if (Number(item.days) > 0) completedParticipants++;
    }
    start = result.LastEvaluatedKey;
  } while (start);
  return { completedParticipants, completionDays };
}
export async function createTable() {
  try {
    await client.send(
      new CreateTableCommand({
        TableName: table,
        BillingMode: 'PAY_PER_REQUEST',
        AttributeDefinitions: [
          { AttributeName: 'pk', AttributeType: 'S' },
          { AttributeName: 'sk', AttributeType: 'S' },
        ],
        KeySchema: [
          { AttributeName: 'pk', KeyType: 'HASH' },
          { AttributeName: 'sk', KeyType: 'RANGE' },
        ],
      }),
    );
  } catch (error) {
    if (!(error instanceof Error) || error.name !== 'ResourceInUseException') throw error;
  }
  await waitUntilTableExists({ client, maxWaitTime: 45 }, { TableName: table });
}
