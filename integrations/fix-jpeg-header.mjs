// @ts-check
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// 一部のカメラ（GPEncoder）の JPEG は、APPn セグメントがなく SOI の直後に SOF が来る。
// Astro は最初のセグメントを読み飛ばすためサイズを取得できず NoImageMetadata になる。
// SOI の直後に標準の JFIF ヘッダーを挿入して回避する（再圧縮しないので画質は変わらない）。

const JPEG_EXT = /\.jpe?g$/i;
const JFIF_APP0 = Buffer.from('ffe000104a46494600010100000100010000', 'hex');

/** @param {Buffer} buf */
function needsFix(buf) {
	return (
		buf.length > 4 &&
		buf.readUInt16BE(0) === 0xffd8 && // SOI
		buf[2] === 0xff &&
		[0xc0, 0xc1, 0xc2].includes(buf[3]) && // SOF0-2
		buf.readUInt16BE(buf.length - 2) === 0xffd9 // EOI（コピー途中のファイルは触らない）
	);
}

/** @param {string} path */
async function fixFile(path) {
	const buf = await readFile(path);
	if (!needsFix(buf)) return false;
	await writeFile(path, Buffer.concat([buf.subarray(0, 2), JFIF_APP0, buf.subarray(2)]));
	return true;
}

/** @returns {import('astro').AstroIntegration} */
export default function fixJpegHeader() {
	let root = '';
	let srcDir = '';

	return {
		name: 'fix-jpeg-header',
		hooks: {
			// dev / build の開始時に src 以下をまとめて処理する
			'astro:config:setup': async ({ config, logger }) => {
				root = fileURLToPath(config.root);
				srcDir = fileURLToPath(config.srcDir);
				for (const file of await readdir(srcDir, { recursive: true })) {
					if (!JPEG_EXT.test(file)) continue;
					const path = join(srcDir, file);
					if (await fixFile(path)) logger.info(`JPEG ヘッダーを補正しました: ${relative(root, path)}`);
				}
			},
			// dev の起動中に追加された画像も処理する
			'astro:server:setup': ({ server, logger }) => {
				/** @param {string} path */
				const onChange = async (path) => {
					if (!path.startsWith(srcDir) || !JPEG_EXT.test(path)) return;
					try {
						if (await fixFile(path)) logger.info(`JPEG ヘッダーを補正しました: ${relative(root, path)}`);
					} catch (e) {
						logger.warn(`JPEG ヘッダーを補正できませんでした: ${relative(root, path)} (${e})`);
					}
				};
				server.watcher.on('add', onChange);
				server.watcher.on('change', onChange);
			},
		},
	};
}
