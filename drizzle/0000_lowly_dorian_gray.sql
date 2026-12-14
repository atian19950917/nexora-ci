CREATE TABLE `clients` (
	`key` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`owner` text NOT NULL,
	`version` integer NOT NULL,
	`profile` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `clients_customer_id_unique` ON `clients` (`customer_id`);--> statement-breakpoint
CREATE TABLE `history` (
	`id` text PRIMARY KEY NOT NULL,
	`actor` text NOT NULL,
	`date` text NOT NULL,
	`action` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `staff` (
	`name` text PRIMARY KEY NOT NULL,
	`email` text,
	`permissions` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `staff_email_unique` ON `staff` (`email`);