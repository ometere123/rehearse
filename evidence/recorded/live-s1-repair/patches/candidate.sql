INSERT INTO items (sku, name, unit_price_cents, initial_stock, on_hand)
SELECT sku, name, CAST(ROUND(price * 100) AS INTEGER), stock, on_hand FROM v1_items;
INSERT INTO orders (id, created_at, customer_ref, status, total_cents)
SELECT id, created_at, customer, 'complete', CAST(ROUND(total * 100) AS INTEGER) FROM v1_orders;
INSERT INTO order_lines (order_id, sku, quantity, unit_price_cents)
SELECT order_id, sku, qty, CAST(ROUND(price * 100) AS INTEGER) FROM v1_order_lines;
