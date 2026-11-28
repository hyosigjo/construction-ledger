// 파일 저장소 — data/ 폴더의 JSON 파일이 원본. 서버(server.mjs)와 CLI(cli.mjs)가 함께 씁니다.
//   data/meta.json      설정(사업체 목록 등)        [{ id:'settings', ... }]
//   data/sites.json     현장(공사)                  [{ id, companyId, name, ... }]
//   data/workers.json   근로자 명부                 [{ id, companyId, name, dailyWage, ... }]
//   data/done.json      신고 완료 체크              [{ id:'<key>', doneAt, receiptId? }]
//   data/logs/YYYY-MM.json  월별 현장 일지           [{ id, companyId, siteId, date, attendance[], expenses[], income[] }]
//   data/receipts/<id>.jpg  영수증·접수증 사진
import fs from 'node:fs/promises';
import path from 'node:path';

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic' };

export class FileStore {
  constructor(dataDir) { this.dir = dataDir; }
  async ensure() {
    await fs.mkdir(path.join(this.dir, 'logs'), { recursive: true });
    await fs.mkdir(path.join(this.dir, 'receipts'), { recursive: true });
  }
  async readJSON(file) {
    try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  }
  async writeJSON(file, data) {
    const tmp = file + '.tmp';
    await fs.writeFile(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
    await fs.rename(tmp, file);
  }
  storeFile(store) { return path.join(this.dir, `${store}.json`); }
  logFile(ymd) { return path.join(this.dir, 'logs', `${String(ymd).slice(0, 7)}.json`); }
  async logFiles() {
    try { return (await fs.readdir(path.join(this.dir, 'logs'))).filter((f) => /^\d{4}-\d{2}\.json$/.test(f)).sort().map((f) => path.join(this.dir, 'logs', f)); }
    catch { return []; }
  }

  async all(store) {
    if (store === 'logs') { const out = []; for (const f of await this.logFiles()) out.push(...await this.readJSON(f)); return out; }
    return this.readJSON(this.storeFile(store));
  }
  async get(store, id) { return (await this.all(store)).find((x) => x.id === id) || null; }
  async put(store, obj) {
    if (!obj || !obj.id) throw new Error('id가 필요합니다');
    if (store === 'logs') {
      if (!obj.date) throw new Error('일지에는 date가 필요합니다');
      // 날짜가 바뀌어 다른 달 파일에 있던 기록이면 제거
      for (const f of await this.logFiles()) {
        if (f === this.logFile(obj.date)) continue;
        const arr = await this.readJSON(f);
        if (arr.some((x) => x.id === obj.id)) await this.writeJSON(f, arr.filter((x) => x.id !== obj.id));
      }
      const f = this.logFile(obj.date);
      const arr = (await this.readJSON(f)).filter((x) => x.id !== obj.id);
      arr.push(obj); arr.sort((a, b) => a.date.localeCompare(b.date));
      await this.writeJSON(f, arr);
      return obj;
    }
    const f = this.storeFile(store);
    const arr = (await this.readJSON(f)).filter((x) => x.id !== obj.id);
    arr.push(obj);
    await this.writeJSON(f, arr);
    return obj;
  }
  async del(store, id) {
    if (store === 'logs') {
      for (const f of await this.logFiles()) {
        const arr = await this.readJSON(f);
        if (arr.some((x) => x.id === id)) await this.writeJSON(f, arr.filter((x) => x.id !== id));
      }
      return;
    }
    const f = this.storeFile(store);
    await this.writeJSON(f, (await this.readJSON(f)).filter((x) => x.id !== id));
  }
  async clear(store) {
    if (store === 'logs') { for (const f of await this.logFiles()) await fs.unlink(f); return; }
    if (store === 'receipts') { for (const r of await this.listReceipts()) await this.delReceipt(r.id); return; }
    await this.writeJSON(this.storeFile(store), []);
  }

  // ── 사진 ──
  async listReceipts() {
    try {
      const files = (await fs.readdir(path.join(this.dir, 'receipts'))).filter((f) => !f.startsWith('.'));
      return files.map((f) => ({ id: f.replace(/\.[^.]+$/, ''), file: f }));
    } catch { return []; }
  }
  async findReceiptFile(id) {
    const r = (await this.listReceipts()).find((x) => x.id === id);
    return r ? path.join(this.dir, 'receipts', r.file) : null;
  }
  async putReceipt(id, buffer, contentType) {
    await this.delReceipt(id);
    const ext = EXT[contentType] || 'jpg';
    const f = path.join(this.dir, 'receipts', `${id}.${ext}`);
    await fs.writeFile(f, buffer);
    return { id, contentType: contentType || 'image/jpeg' };
  }
  async getReceipt(id) {
    const f = await this.findReceiptFile(id);
    if (!f) return null;
    const ext = path.extname(f).slice(1);
    const type = Object.entries(EXT).find(([, e]) => e === ext)?.[0] || 'application/octet-stream';
    return { id, buffer: await fs.readFile(f), contentType: type };
  }
  async delReceipt(id) {
    const f = await this.findReceiptFile(id);
    if (f) await fs.unlink(f);
  }
}
