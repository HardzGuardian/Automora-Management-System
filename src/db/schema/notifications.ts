import { check, index, integer, pgTable, text, unique, uuid } from "drizzle-orm/pg-core";
import { createdAt, inList, tz } from "./_helpers";
import { user } from "./auth";
import { companies } from "./company";

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    title: text("title").notNull(),
    body: text("body"),
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    readAt: tz("read_at"),
    emailStatus: text("email_status"),
    emailAttempts: integer("email_attempts").notNull().default(0),
    emailLastAttemptAt: tz("email_last_attempt_at"),
    emailSentAt: tz("email_sent_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("notifications_user_unread_idx").on(t.userId, t.readAt),
    index("notifications_user_created_idx").on(t.userId, t.createdAt),
    index("notifications_email_queue_idx").on(t.emailStatus, t.emailLastAttemptAt),
    check("notifications_email_status_chk", inList("email_status", ["pending", "sending", "sent", "failed", "skipped"])),
  ],
);

// One row per (event_key, user): re-running a job or retrying a request never duplicates a notification.
export const notificationEvents = pgTable(
  "notification_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    eventKey: text("event_key").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.eventKey, t.userId)],
);
