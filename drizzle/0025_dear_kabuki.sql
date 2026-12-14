ALTER TABLE `regions` ADD `image` text;--> statement-breakpoint
ALTER TABLE `regions` ADD `description` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `regions` ADD `image_revealed` integer DEFAULT false NOT NULL;