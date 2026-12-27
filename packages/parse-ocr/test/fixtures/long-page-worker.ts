// 一页近百万字节的中文，按奇数字节分次写出：父进程每次读到的边界多半落在汉字中间
const page = { id: "x", t: "page", pageNo: 1, kind: "text", quality: "ok", charCount: 1, rss: 0, text: "承租人应当按照约定的期限支付租金，逾期不付的，出租人可以解除合同。".repeat(9000) };
const out = Buffer.from(JSON.stringify(page) + "\n" + JSON.stringify({ id: "x", t: "done", pageCount: 1, peakRss: 0 }) + "\n");
for (let i = 0; i < out.length; i += 65_537) await new Promise((r) => process.stdout.write(out.subarray(i, i + 65_537), r));
