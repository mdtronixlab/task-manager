-- CreateTable
CREATE TABLE "organizations" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "orgId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);


-- Multi-organization: every existing row belongs to the first organization.
-- Named after the current APPLICATION_NAME setting (read before the
-- settings table is rebuilt below). Nothing is deleted.
INSERT INTO "organizations" ("orgId", "name", "slug", "active", "createdAt", "updatedAt")
SELECT 'ORG_000001',
       COALESCE((SELECT "value" FROM "settings" WHERE "key" = 'APPLICATION_NAME'), 'Organisation Task Manager'),
       'main', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP;

-- Keep generateId()'s ORGANIZATION counter in step with the row above.
INSERT INTO "counters" ("name", "value") VALUES ('ORGANIZATION', 1)
  ON CONFLICT("name") DO UPDATE SET "value" = MAX("value", 1);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_activity_log" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "logId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "taskId" TEXT,
    "action" TEXT NOT NULL,
    "field" TEXT,
    "oldValue" TEXT,
    "newValue" TEXT,
    "timestamp" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "metadata" TEXT NOT NULL DEFAULT '{}',
    CONSTRAINT "activity_log_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("userId") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "activity_log_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "tasks" ("taskId") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_activity_log" ("orgId", "action", "field", "id", "logId", "metadata", "newValue", "oldValue", "taskId", "timestamp", "userId") SELECT 'ORG_000001', "action", "field", "id", "logId", "metadata", "newValue", "oldValue", "taskId", "timestamp", "userId" FROM "activity_log";
DROP TABLE "activity_log";
ALTER TABLE "new_activity_log" RENAME TO "activity_log";
CREATE UNIQUE INDEX "activity_log_logId_key" ON "activity_log"("logId");
CREATE INDEX "activity_log_orgId_timestamp_idx" ON "activity_log"("orgId", "timestamp");
CREATE TABLE "new_admin_task_visibility" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "orgId" TEXT NOT NULL,
    "viewerId" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "admin_task_visibility_viewerId_fkey" FOREIGN KEY ("viewerId") REFERENCES "users" ("userId") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "admin_task_visibility_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "users" ("userId") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_admin_task_visibility" ("orgId", "createdAt", "id", "targetId", "viewerId") SELECT 'ORG_000001', "createdAt", "id", "targetId", "viewerId" FROM "admin_task_visibility";
DROP TABLE "admin_task_visibility";
ALTER TABLE "new_admin_task_visibility" RENAME TO "admin_task_visibility";
CREATE INDEX "admin_task_visibility_orgId_idx" ON "admin_task_visibility"("orgId");
CREATE UNIQUE INDEX "admin_task_visibility_viewerId_targetId_key" ON "admin_task_visibility"("viewerId", "targetId");
CREATE TABLE "new_categories" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "categoryId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "new_categories" ("orgId", "active", "categoryId", "createdAt", "description", "id", "name") SELECT 'ORG_000001', "active", "categoryId", "createdAt", "description", "id", "name" FROM "categories";
DROP TABLE "categories";
ALTER TABLE "new_categories" RENAME TO "categories";
CREATE UNIQUE INDEX "categories_categoryId_key" ON "categories"("categoryId");
CREATE INDEX "categories_orgId_idx" ON "categories"("orgId");
CREATE TABLE "new_departments" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "departmentId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "new_departments" ("orgId", "active", "createdAt", "departmentId", "description", "id", "name") SELECT 'ORG_000001', "active", "createdAt", "departmentId", "description", "id", "name" FROM "departments";
DROP TABLE "departments";
ALTER TABLE "new_departments" RENAME TO "departments";
CREATE UNIQUE INDEX "departments_departmentId_key" ON "departments"("departmentId");
CREATE INDEX "departments_orgId_idx" ON "departments"("orgId");
CREATE TABLE "new_push_subscriptions" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "subscriptionId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "push_subscriptions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("userId") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_push_subscriptions" ("orgId", "auth", "createdAt", "endpoint", "id", "p256dh", "subscriptionId", "userId") SELECT 'ORG_000001', "auth", "createdAt", "endpoint", "id", "p256dh", "subscriptionId", "userId" FROM "push_subscriptions";
DROP TABLE "push_subscriptions";
ALTER TABLE "new_push_subscriptions" RENAME TO "push_subscriptions";
CREATE UNIQUE INDEX "push_subscriptions_subscriptionId_key" ON "push_subscriptions"("subscriptionId");
CREATE INDEX "push_subscriptions_orgId_idx" ON "push_subscriptions"("orgId");
CREATE UNIQUE INDEX "push_subscriptions_userId_endpoint_key" ON "push_subscriptions"("userId", "endpoint");
CREATE TABLE "new_settings" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "orgId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "description" TEXT,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_settings" ("orgId", "description", "id", "key", "updatedAt", "value") SELECT 'ORG_000001', "description", "id", "key", "updatedAt", "value" FROM "settings";
DROP TABLE "settings";
ALTER TABLE "new_settings" RENAME TO "settings";
CREATE UNIQUE INDEX "settings_orgId_key_key" ON "settings"("orgId", "key");
CREATE TABLE "new_tasks" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "taskId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "taskDate" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "categoryId" TEXT,
    "priority" TEXT NOT NULL DEFAULT 'MEDIUM',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "dueTime" TEXT,
    "dueReminderSentAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "startedAt" DATETIME,
    "completedAt" DATETIME,
    "completionLat" REAL,
    "completionLng" REAL,
    "completionAccuracy" REAL,
    "deletedAt" DATETIME,
    CONSTRAINT "tasks_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("userId") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "tasks_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "categories" ("categoryId") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_tasks" ("orgId", "categoryId", "completedAt", "completionAccuracy", "completionLat", "completionLng", "createdAt", "deletedAt", "description", "dueReminderSentAt", "dueTime", "id", "priority", "startedAt", "status", "taskDate", "taskId", "title", "updatedAt", "userId") SELECT 'ORG_000001', "categoryId", "completedAt", "completionAccuracy", "completionLat", "completionLng", "createdAt", "deletedAt", "description", "dueReminderSentAt", "dueTime", "id", "priority", "startedAt", "status", "taskDate", "taskId", "title", "updatedAt", "userId" FROM "tasks";
DROP TABLE "tasks";
ALTER TABLE "new_tasks" RENAME TO "tasks";
CREATE UNIQUE INDEX "tasks_taskId_key" ON "tasks"("taskId");
CREATE INDEX "tasks_orgId_taskDate_idx" ON "tasks"("orgId", "taskDate");
CREATE TABLE "new_users" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "userId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "departmentId" TEXT,
    "designation" TEXT,
    "avatar" TEXT,
    "phone" TEXT,
    "weeklyOff" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "users_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "departments" ("departmentId") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_users" ("orgId", "active", "avatar", "createdAt", "departmentId", "designation", "email", "id", "name", "phone", "role", "updatedAt", "userId", "weeklyOff") SELECT 'ORG_000001', "active", "avatar", "createdAt", "departmentId", "designation", "email", "id", "name", "phone", "role", "updatedAt", "userId", "weeklyOff" FROM "users";
DROP TABLE "users";
ALTER TABLE "new_users" RENAME TO "users";
CREATE UNIQUE INDEX "users_userId_key" ON "users"("userId");
CREATE INDEX "users_email_idx" ON "users"("email");
CREATE UNIQUE INDEX "users_orgId_email_key" ON "users"("orgId", "email");
CREATE TABLE "new_whatsapp_message_logs" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "logId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "templateId" TEXT,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "whatsapp_message_logs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("userId") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_whatsapp_message_logs" ("orgId", "createdAt", "error", "id", "kind", "logId", "phone", "status", "templateId", "userId") SELECT 'ORG_000001', "createdAt", "error", "id", "kind", "logId", "phone", "status", "templateId", "userId" FROM "whatsapp_message_logs";
DROP TABLE "whatsapp_message_logs";
ALTER TABLE "new_whatsapp_message_logs" RENAME TO "whatsapp_message_logs";
CREATE UNIQUE INDEX "whatsapp_message_logs_logId_key" ON "whatsapp_message_logs"("logId");
CREATE INDEX "whatsapp_message_logs_createdAt_idx" ON "whatsapp_message_logs"("createdAt");
CREATE INDEX "whatsapp_message_logs_orgId_idx" ON "whatsapp_message_logs"("orgId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "organizations_orgId_key" ON "organizations"("orgId");

-- CreateIndex
CREATE UNIQUE INDEX "organizations_slug_key" ON "organizations"("slug");

