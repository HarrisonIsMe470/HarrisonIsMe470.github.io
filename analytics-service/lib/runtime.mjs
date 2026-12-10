import { neon } from '@neondatabase/serverless';
import { createHandler } from './analytics.mjs';
let sql;
const query = (text, params) => {
  sql ||= neon(process.env.DATABASE_URL);
  return sql.query(text, params);
};
export const handle = createHandler({ query });
