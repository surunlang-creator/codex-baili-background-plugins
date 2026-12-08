#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { copyFile, readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';

const usage = '用法: codex-background-macos [--help]\n将随 npm 包提供的 macOS 安装 ZIP 保存到当前目录。';
const [, , ...args] = process.argv;

async function main() {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
    console.log(usage);
    return;
  }
  if (args.length) throw new Error(usage);

  const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const name = 'Codex-Background-' + version + '-macos-arm64.zip';
  const archive = new URL('../release/' + name, import.meta.url);
  const expected = (await readFile(new URL('../release/sha256.txt', import.meta.url), 'utf8')).trim();
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(archive)) hash.update(chunk);
  if (hash.digest('hex') !== expected) throw new Error('安装包 SHA-256 校验失败。');

  const destination = resolve(name);
  await copyFile(archive, destination, constants.COPYFILE_EXCL);
  console.log('已保存 ' + destination);
  console.log('解压后，将 Codex Background.app 放入个人「应用程序」文件夹，再打开完成首次设置。');
}

main().catch(error => {
  console.error(error.code === 'EEXIST'
    ? '当前目录已有同名安装包 ' + basename(error.dest) + '。请换一个目录再运行。'
    : error.message);
  process.exitCode = 1;
});
