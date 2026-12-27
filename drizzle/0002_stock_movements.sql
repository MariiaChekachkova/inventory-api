CREATE TABLE `stock_movements` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`product_id` integer NOT NULL,
	`type` text NOT NULL,
	`quantity` integer NOT NULL,
	`stock_level_after` integer NOT NULL,
	`note` text,
	`recorded_by` integer NOT NULL,
	`recorded_at` integer NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`recorded_by`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "stock_movements_type_check" CHECK("stock_movements"."type" in ('receipt', 'write_off')),
	CONSTRAINT "stock_movements_quantity_check" CHECK("stock_movements"."quantity" > 0 and "stock_movements"."quantity" <= 1000000000),
	CONSTRAINT "stock_movements_stock_level_after_check" CHECK("stock_movements"."stock_level_after" >= 0 and "stock_movements"."stock_level_after" <= 1000000000000)
);
--> statement-breakpoint
CREATE INDEX `stock_movements_product_id_id_idx` ON `stock_movements` (`product_id`,`id`);