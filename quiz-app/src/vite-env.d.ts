/// <reference types="vite/client" />

/** package.json 的 version 與 repository.url：vite.config.ts 的 shared.define 注入，vitest 用同一份（見 data/app-meta.ts） */
declare const __APP_VERSION__: string;
declare const __REPO_URL__: string;

/** 主題庫：vite.config.ts 的 mainBankShards 把 data/integrated_dataset.json 切片出貨再接回來 */
declare module 'virtual:main-bank' {
  const data: typeof import('./data/integrated_dataset.json');
  export default data;
}
