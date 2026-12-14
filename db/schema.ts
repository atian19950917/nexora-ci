import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const staff = sqliteTable('staff', {
  name: text().primaryKey().notNull(),
  email: text().unique(),
  permissions: text().notNull(),
});

export const clients = sqliteTable('clients', {
  key: text().primaryKey().notNull(),
  customerId: text('customer_id').unique().notNull(),
  owner: text().notNull(),
  version: integer().notNull(),
  profile: text().notNull(),
  deletedAt: text('deleted_at'),
});

export const history = sqliteTable('history', {
  id: text().primaryKey().notNull(),
  actor: text().notNull(),
  date: text().notNull(),
  action: text().notNull(),
});

export const staffAuth = sqliteTable('staff_auth', {
  email: text().primaryKey().notNull(),
  iterations: integer().notNull(),
  salt: text().notNull(),
  hash: text().notNull(),
  updatedAt: text('updated_at').notNull(),
});
