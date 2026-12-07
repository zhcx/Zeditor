import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, tableToHTML, tableToTSV } from '../src/utils/tableExport.ts';
import { tableDataRows } from '../src/utils/markdownTable.ts';

const doc = [
  '| 名称 | 数量 |',
  '| --- | ---: |',
  '| 香蕉 | 30 |',
  '| 苹果 | 10 |',
].join('\n');

test('tableDataRows 取光标所在表格的正文行（含表头）', () => {
  const rows = tableDataRows(doc, doc.indexOf('香蕉'));
  assert.deepEqual(rows, [
    ['名称', '数量'],
    ['香蕉', '30'],
    ['苹果', '10'],
  ]);
  assert.equal(tableDataRows('普通段落', 0), null, '不在表格内返回 null');
});

test('tableToTSV 以制表符分列、换行分行', () => {
  const rows = [
    ['名称', '数量'],
    ['香蕉', '30'],
    ['苹果', '10'],
  ];
  assert.equal(tableToTSV(rows), '名称\t数量\n香蕉\t30\n苹果\t10');
});

test('tableToTSV 清洗单元格内的制表符与换行', () => {
  const rows = [['a\tb', 'c\nd'], ['e', 'f']];
  // 同行单元格以制表符连接，行与行之间以换行连接；单元格内的 \t 与 \n 替换为空格。
  assert.equal(tableToTSV(rows), 'a b\tc d\ne\tf');
});

test('tableToHTML 首行作表头、其余作表体', () => {
  const rows = [
    ['名称', '数量'],
    ['香蕉', '30'],
  ];
  const html = tableToHTML(rows);
  assert.match(html, /^<table style="border-collapse:collapse">/);
  assert.match(html, /<thead><tr><th>名称<\/th><th>数量<\/th><\/tr><\/thead>/);
  assert.match(html, /<tbody><tr><td>香蕉<\/td><td>30<\/td><\/tr><\/tbody>/);
  assert.match(html, /<\/table>$/);
});

test('tableToHTML 可关闭表头、可去掉样式', () => {
  const rows = [['香蕉', '30']];
  const noHeader = tableToHTML(rows, { header: false });
  assert.doesNotMatch(noHeader, /<thead>/);
  assert.match(noHeader, /<tbody><tr><td>香蕉<\/td>/);
  const noStyle = tableToHTML(rows, { style: '' });
  assert.match(noStyle, /^<table>/);
  assert.doesNotMatch(noStyle, /style=/);
});

test('tableToHTML 转义特殊字符防止注入', () => {
  const rows = [['<script>', 'a & b'], ['"quoted"', "x<y"]];
  const html = tableToHTML(rows);
  assert.doesNotMatch(html, /<script>/, '脚本标签被转义');
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /a &amp; b/);
  assert.match(html, /&quot;quoted&quot;/);
  assert.match(html, /x&lt;y/);
});

test('tableToHTML 空行返回空串', () => {
  assert.equal(tableToHTML([]), '');
});

test('escapeHtml 转义 & < > "', () => {
  assert.equal(escapeHtml('<a href="x">&</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
});

test('完整链路：Markdown 表格 → tableDataRows → TSV/HTML', () => {
  const rows = tableDataRows(doc, doc.indexOf('30'))!;
  assert.equal(tableToTSV(rows), '名称\t数量\n香蕉\t30\n苹果\t10');
  const html = tableToHTML(rows);
  assert.match(html, /<th>名称<\/th>/);
  assert.match(html, /<td>香蕉<\/td><td>30<\/td>/);
});