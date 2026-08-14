import dotenv from 'dotenv';
import Database from 'better-sqlite3';
import cors from 'cors';
import express from 'express';
import { fileURLToPath } from 'node:url';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });

const app = express();
const db = new Database('smartstock.db');
const port = Number(process.env.PORT) || 4000;
db.pragma('journal_mode = WAL');
db.exec(`CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, category TEXT NOT NULL, purchasePrice REAL NOT NULL CHECK (purchasePrice >= 0), sellingPrice REAL NOT NULL CHECK (sellingPrice >= 0), currentStock INTEGER NOT NULL CHECK (currentStock >= 0), minimumStock INTEGER NOT NULL CHECK (minimumStock >= 0), createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updatedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS low_stock_notifications (productId INTEGER PRIMARY KEY, message TEXT NOT NULL, createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(productId) REFERENCES products(id) ON DELETE CASCADE)`);

const netlifyHostRegex = /(?:^|\.)netlify\.app$/i;
app.use(cors({
  origin(origin, callback) {
    if (!origin) return callback(null, true);
    try {
      const hostname = new URL(origin).hostname;
      if (netlifyHostRegex.test(hostname) || hostname === 'localhost' || hostname === '127.0.0.1') return callback(null, true);
    } catch (e) {}
    return callback(new Error('Not allowed by CORS'));
  },
  credentials: true,
}));
app.use(express.json());

const productView = (p) => ({ ...p, status: p.currentStock <= p.minimumStock ? 'LOW_STOCK' : 'IN_STOCK' });
const findProduct = (id) => db.prepare('SELECT * FROM products WHERE id=?').get(id);
function syncLowStockNotification(product) {
  if (product.currentStock <= product.minimumStock) {
    const message = `${product.name} is low on stock — ${product.currentStock} units remaining, minimum required: ${product.minimumStock}.`;
    db.prepare('INSERT INTO low_stock_notifications (productId, message) VALUES (?, ?) ON CONFLICT(productId) DO UPDATE SET message=excluded.message').run(product.id, message);
  } else db.prepare('DELETE FROM low_stock_notifications WHERE productId=?').run(product.id);
}
function validate(b) {
  const fields = ['name', 'category', 'purchasePrice', 'sellingPrice', 'currentStock', 'minimumStock'];
  if (fields.some((k) => b[k] === undefined || b[k] === '')) return 'All product fields are required.';
  if (!String(b.name).trim() || !String(b.category).trim()) return 'Name and category are required.';
  const nums = ['purchasePrice', 'sellingPrice', 'currentStock', 'minimumStock'];
  if (nums.some((k) => !Number.isFinite(Number(b[k])) || Number(b[k]) < 0)) return 'Prices and stock must be non-negative.';
  if (!Number.isInteger(Number(b.currentStock)) || !Number.isInteger(Number(b.minimumStock))) return 'Stock must be whole numbers.';
}
const values = (b) => [b.name.trim(), b.category.trim(), Number(b.purchasePrice), Number(b.sellingPrice), Number(b.currentStock), Number(b.minimumStock)];

app.get('/api/health', (_req, res) => res.json({ status: 'ok', service: 'SmartStock API' }));
app.get('/api/products', (req, res) => { const term = String(req.query.search || '').trim(); const rows = term ? db.prepare('SELECT * FROM products WHERE name LIKE ? OR category LIKE ? ORDER BY id DESC').all(`%${term}%`, `%${term}%`) : db.prepare('SELECT * FROM products ORDER BY id DESC').all(); res.json(rows.map(productView)); });
app.get('/api/dashboard', (_req, res) => { const products = db.prepare('SELECT * FROM products ORDER BY updatedAt DESC').all().map(productView); const totals = products.reduce((a, p) => ({ totalProducts: a.totalProducts + 1, totalStock: a.totalStock + p.currentStock, inventoryValue: a.inventoryValue + p.currentStock * p.purchasePrice, lowStockCount: a.lowStockCount + (p.status === 'LOW_STOCK' ? 1 : 0) }), { totalProducts: 0, totalStock: 0, inventoryValue: 0, lowStockCount: 0 }); const notifications = db.prepare('SELECT productId AS id, message, createdAt FROM low_stock_notifications ORDER BY createdAt DESC').all(); res.json({ ...totals, lowStockProducts: products.filter((p) => p.status === 'LOW_STOCK'), notifications }); });
function inventoryFacts() {
  const products = db.prepare('SELECT * FROM products ORDER BY name').all().map(productView);
  const facts = products.map((p) => ({ name: p.name, category: p.category, currentStock: p.currentStock, minimumStock: p.minimumStock, requiredRestock: Math.max(0, p.minimumStock - p.currentStock), purchasePrice: p.purchasePrice, sellingPrice: p.sellingPrice, inventoryValue: p.currentStock * p.purchasePrice, potentialSalesValue: p.currentStock * p.sellingPrice, profitPerUnit: p.sellingPrice - p.purchasePrice, lowStock: p.status === 'LOW_STOCK' }));
  return { products: facts, totalInventoryValue: facts.reduce((sum, p) => sum + p.inventoryValue, 0), totalPotentialSalesValue: facts.reduce((sum, p) => sum + p.potentialSalesValue, 0) };
}
function localAnswer(question, inventory) {
  const q = question.toLowerCase(); const low = inventory.products.filter((p) => p.lowStock); const names = (items) => items.map((p) => `${p.name} (${p.currentStock}/${p.minimumStock}; need ${p.requiredRestock})`).join(', ');
  if (!inventory.products.length) return 'There are no products in your inventory yet.';
  if (q.includes('highest') && q.includes('price')) { const product = [...inventory.products].sort((a, b) => b.sellingPrice - a.sellingPrice)[0]; return `${product.name} has the highest selling price at ₹${product.sellingPrice.toFixed(2)} per unit.`; }
  if (q.includes('value')) return `Your current inventory cost value is ₹${inventory.totalInventoryValue.toFixed(2)}.`;
  if (q.includes('restock') || q.includes('low') || q.includes('stock need') || q.includes('how much stock')) return low.length ? `Products needing restock: ${names(low)}. These quantities are the minimum needed to reach their stock levels.` : 'No products are at or below their minimum stock.';
  if (q.includes('summary')) return `You have ${inventory.products.length} products, ${inventory.products.reduce((sum, p) => sum + p.currentStock, 0)} total units, and ₹${inventory.totalInventoryValue.toFixed(2)} in inventory value. ${low.length ? `Low-stock products: ${names(low)}.` : 'No products are low on stock.'}`;
  return `Inventory summary: ${inventory.products.length} products, ₹${inventory.totalInventoryValue.toFixed(2)} current inventory value. ${low.length ? `Restock: ${names(low)}.` : 'No products are low on stock.'}`;
}
app.post('/api/ai/inventory', async (req, res) => {
  const question = String(req.body.question || '').trim();
  if (!question) return res.status(400).json({ error: 'Please enter an inventory question.' });
  const inventory = inventoryFacts(); const fallback = localAnswer(question, inventory);
  if (!process.env.OPENROUTER_API_KEY) return res.json({ answer: fallback, source: 'local', notice: 'OpenRouter AI is not configured, so this answer was generated from verified inventory calculations.' });
  try {
    const response = await fetch(`${process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1'}/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: process.env.OPENROUTER_MODEL || 'openrouter/free', messages: [{ role: 'system', content: 'You are a concise inventory assistant. Use only the verified facts supplied by the backend. Never invent quantities, prices, or products. Treat calculations as authoritative; mention specific names and values when useful.' }, { role: 'user', content: `Question: ${question}\nVerified inventory facts: ${JSON.stringify(inventory)}` }], temperature: 0.2, max_tokens: 300 }) });
    if (!response.ok) throw new Error(`OpenRouter request failed with ${response.status}`);
    const data = await response.json(); const answer = data.choices?.[0]?.message?.content;
    res.json({ answer: answer || fallback, source: answer ? 'openrouter' : 'local', notice: answer ? '' : 'OpenRouter returned no answer; shown is a verified local response.' });
  } catch { res.json({ answer: fallback, source: 'local', notice: 'OpenRouter AI is unavailable; shown is a verified local response.' }); }
});
app.post('/api/products', (req, res) => { const error = validate(req.body); if (error) return res.status(400).json({ error }); const result = db.prepare('INSERT INTO products (name, category, purchasePrice, sellingPrice, currentStock, minimumStock) VALUES (?, ?, ?, ?, ?, ?)').run(...values(req.body)); const product = findProduct(result.lastInsertRowid); syncLowStockNotification(product); res.status(201).json(productView(product)); });
app.put('/api/products/:id', (req, res) => { const error = validate(req.body); if (error) return res.status(400).json({ error }); const result = db.prepare('UPDATE products SET name=?, category=?, purchasePrice=?, sellingPrice=?, currentStock=?, minimumStock=?, updatedAt=CURRENT_TIMESTAMP WHERE id=?').run(...values(req.body), req.params.id); if (!result.changes) return res.status(404).json({ error: 'Product not found.' }); const product = findProduct(req.params.id); syncLowStockNotification(product); res.json(productView(product)); });
app.patch('/api/products/:id/stock', (req, res) => { const change = Number(req.body.change); if (!Number.isInteger(change) || !change) return res.status(400).json({ error: 'Stock change must be a non-zero whole number.' }); const product = findProduct(req.params.id); if (!product) return res.status(404).json({ error: 'Product not found.' }); if (product.currentStock + change < 0) return res.status(400).json({ error: 'Stock cannot go below zero.' }); db.prepare('UPDATE products SET currentStock=currentStock + ?, updatedAt=CURRENT_TIMESTAMP WHERE id=?').run(change, req.params.id); const updated = findProduct(req.params.id); syncLowStockNotification(updated); res.json(productView(updated)); });
app.delete('/api/products/:id', (req, res) => { db.prepare('DELETE FROM low_stock_notifications WHERE productId=?').run(req.params.id); const result = db.prepare('DELETE FROM products WHERE id=?').run(req.params.id); if (!result.changes) return res.status(404).json({ error: 'Product not found.' }); res.status(204).end(); });
app.listen(port, '0.0.0.0', () => console.log(`SmartStock API listening on http://0.0.0.0:${port}`));
