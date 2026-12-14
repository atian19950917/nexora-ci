CREATE TABLE `staff_auth` (
	`email` text PRIMARY KEY NOT NULL,
	`iterations` integer NOT NULL,
	`salt` text NOT NULL,
	`hash` text NOT NULL,
	`updated_at` text NOT NULL
);
