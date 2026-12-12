import { parseTable, wordsToCSV } from '../assets/core/io.js';
import { applyGrade, makeWord } from '../assets/core/srs.js';

const csv = '单词,音标,释义\r\nabandon,"ə\'bændən",放弃\r\nabnormal,,"不正常的, 变态的"';
const items = parseTable(csv);
console.log('CSV parse:', JSON.stringify(items));
if (items.length !== 2) throw new Error('CSV 解析数量不对');
if (items[0].term !== 'abandon' || items[0].phonetic !== "ə'bændən") throw new Error('CSV 字段错');
if (items[1].meaning !== '不正常的, 变态的') throw new Error('CSV 引号内逗号没处理好');

const w = makeWord({ term: 'test', meaning: '测试' });
let x = applyGrade(w, 'good');
x = applyGrade(x, 'good');
x = applyGrade(x, 'easy');
x = applyGrade(x, 'again');
console.log('SRS:', { interval: x.interval, ease: x.ease, reps: x.reps, lapses: x.lapses, status: x.status });
if (x.lapses !== 1 || x.reps !== 0) throw new Error('SRS 状态错');

const line = wordsToCSV([{ term: 'a,b', meaning: '甲', phonetic: 'x', pos: '', example: '', exampleZh: '', unit: '', tags: [], note: '' }]).split('\r\n')[1];
console.log('CSV export:', line);
if (!line.startsWith('"a,b"')) throw new Error('CSV 导出转义错');

console.log('ALL PASS');
