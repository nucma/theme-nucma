import { defineConfig } from 'vite'
import { build as esbuild } from 'esbuild'
import { resolve } from 'path'
import { existsSync, copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import packageJson from './package.json' with { type: 'json' }

const rootDir = import.meta.dirname

// 本地想预览「成员稀少时星图补假成员」的效果，用 HALO_THEME_DEV=1 npm run dev 构建。
// 生产 / 默认构建下 __DEV__ 折叠成 false，假成员连同注入分支被 tree-shake 掉。
const devMode = process.env.HALO_THEME_DEV === '1' || process.env.HALO_THEME_DEV === 'true'

export default defineConfig({
  base: './',
  build: {
    outDir: 'templates/assets',
    emptyOutDir: false,
    rollupOptions: {
      input: {
        main: resolve(rootDir, 'src/css/main.css'),
        // HALO-007：按页拆分的样式，只在对应页面模板按需 <link>，首屏不再下载全站 CSS
        'page-members': resolve(rootDir, 'src/css/pages/members.css'),
        'page-claim': resolve(rootDir, 'src/css/pages/claim.css'),
        'page-submit': resolve(rootDir, 'src/css/pages/submit.css'),
        'page-topics': resolve(rootDir, 'src/css/pages/topics.css'),
        'page-archive': resolve(rootDir, 'src/css/pages/archive.css'),
        'page-post': resolve(rootDir, 'src/css/pages/post.css'),
      },
      output: {
        assetFileNames: 'css/[name].[ext]',
        entryFileNames: 'js/[name].js',
      },
    },
  },
  plugins: [
    {
      name: 'build-js',
      apply: 'build',
      buildStart: () => {
        rmSync(resolve(rootDir, 'templates/assets/css/main.css'), { force: true })
        // 晚安报名页外置样式：由 src/goodnight/page.css 原样复制，模板以 <link> 引入
        rmSync(resolve(rootDir, 'templates/assets/css/goodnight-page.css'), { force: true })
        // 分包文件名带 hash，逐个删除会让上一轮的死分包留在包里，只能整目录重建。
        rmSync(resolve(rootDir, 'templates/assets/js'), { recursive: true, force: true })
        rmSync(resolve(rootDir, 'templates/assets/fonts/KuaiKanShiJieTi.woff2'), { force: true })
        // 已下线且无任何源码引用的 1.8MB 手写体（HALO-007）
        rmSync(resolve(rootDir, 'templates/assets/css/GnWenKai.woff2'), { force: true })
        rmSync(resolve(rootDir, 'templates/assets/data'), { recursive: true, force: true })
        rmSync(resolve(rootDir, 'templates/assets/err404'), { recursive: true, force: true })
        rmSync(resolve(rootDir, 'templates/assets/auth'), { recursive: true, force: true })
        rmSync(resolve(rootDir, 'templates/assets/footer'), { recursive: true, force: true })
        rmSync(resolve(rootDir, 'templates/assets/console'), { recursive: true, force: true })
        rmSync(resolve(rootDir, 'templates/assets/build-info.json'), { force: true })
      },
      closeBundle: async () => {
        // 喜茶风晚安页稚笔字体：按实际用字子集化后外置，避免 2.39MB base64 内嵌拖慢首屏
        const zhibiSrc = resolve(rootDir, 'src/fonts/Zhibi-subset.woff2')
        if (existsSync(zhibiSrc)) {
          mkdirSync(resolve(rootDir, 'templates/assets/fonts'), { recursive: true })
          copyFileSync(zhibiSrc, resolve(rootDir, 'templates/assets/fonts/Zhibi-subset.woff2'))
        }
        // 晚安页真实月面图：cqxql 引用了该文件但漏推，本地补齐并随构建复制
        const moonSrc = resolve(rootDir, 'src/css/gn-moon-real.png')
        if (existsSync(moonSrc)) {
          mkdirSync(resolve(rootDir, 'templates/assets/css'), { recursive: true })
          copyFileSync(moonSrc, resolve(rootDir, 'templates/assets/css/gn-moon-real.png'))
        }
        // v2 写实月面：保留资源兼容旧缓存引用
        const moonV2 = resolve(rootDir, 'src/css/gn-moon-real-v2.svg')
        if (existsSync(moonV2)) {
          mkdirSync(resolve(rootDir, 'templates/assets/css'), { recursive: true })
          copyFileSync(moonV2, resolve(rootDir, 'templates/assets/css/gn-moon-real-v2.svg'))
        }
        // 晚安页日/月造型：默认金黄月牙（凹朝左）+ 柔光金盘
        const cssAssetDir = resolve(rootDir, 'templates/assets/css')
        for (const name of ['gn-moon-crescent.svg', 'gn-sun.svg']) {
          const src = resolve(rootDir, 'src/css', name)
          if (existsSync(src)) {
            mkdirSync(cssAssetDir, { recursive: true })
            copyFileSync(src, resolve(cssAssetDir, name))
          }
        }
        // 晚安计划背景音乐：外置成本地文件，避免网易云外链的 302 跳转和时效签名
        const audioDir = resolve(rootDir, 'templates/assets/audio')
        for (const name of ['goodnight-bgm.mp3', 'goodnight-bgm-2.wav']) {
          const src = resolve(rootDir, 'src/audio', name)
          if (existsSync(src)) {
            mkdirSync(audioDir, { recursive: true })
            copyFileSync(src, resolve(audioDir, name))
          }
        }
        const jsSrc = resolve(rootDir, 'src/js/main.js')
        const membersSrc = resolve(rootDir, 'src/js/members.js')
        const linksSrc = resolve(rootDir, 'src/js/links.js')
        const claimSrc = resolve(rootDir, 'src/js/claim.js')
        const submitSrc = resolve(rootDir, 'src/js/submit.js')
        const outDir = resolve(rootDir, 'templates/assets/js')
        const skySrc = resolve(rootDir, 'src/js/modules/goodnight-sky.js')
        if (existsSync(skySrc)) {
          mkdirSync(outDir, { recursive: true })
          copyFileSync(skySrc, resolve(outDir, 'goodnight-sky.js'))
        }
        const phaseSrc = resolve(rootDir, 'src/js/modules/goodnight-moon-phase.js')
        if (existsSync(phaseSrc)) {
          mkdirSync(outDir, { recursive: true })
          copyFileSync(phaseSrc, resolve(outDir, 'goodnight-moon-phase.js'))
        }
        // 晚安页成功庆祝层复用成员黑金卡的金箔粒子：把 ESM 模块转成经典脚本（挂 window.gnCreateFoil），
        // 避免在模板内联几百行、也避免再维护一份实现。
        const foilSrc = resolve(rootDir, 'src/js/modules/foil.js')
        if (existsSync(foilSrc)) {
          mkdirSync(outDir, { recursive: true })
          const foilCode = readFileSync(foilSrc, 'utf8')
            .replace('export function createFoil', 'function createFoil')
          writeFileSync(
            resolve(outDir, 'goodnight-foil.js'),
            '/* generated from src/js/modules/foil.js */\n(function(){\n' + foilCode +
              '\nwindow.gnCreateFoil = createFoil;\n})();\n',
          )
        }
        if (!existsSync(jsSrc)) return
        mkdirSync(outDir, { recursive: true })
        await esbuild({
          entryPoints: [jsSrc],
          bundle: true,
          outfile: resolve(outDir, 'main.js'),
          format: 'iife',
          target: 'es2018',
          minify: true,
          legalComments: 'none',
          logLevel: 'info',
        })
        const pageEntries = [membersSrc, linksSrc, claimSrc, submitSrc].filter(existsSync)
        if (pageEntries.length) {
          await esbuild({
            entryPoints: pageEntries,
            bundle: true,
            outdir: outDir,
            format: 'esm',
            splitting: true,
            entryNames: '[name]',
            chunkNames: 'chunks/[name]-[hash]',
            target: 'es2018',
            minify: true,
            legalComments: 'none',
            logLevel: 'info',
            define: { __DEV__: String(devMode) },
          })
        }
        // 成员页的经典脚本兜底包：同一个入口打 iife，不产生 import、不依赖 <script type="module">。
        // 只在 module 版 3.2 秒内没跑起来时才被模板加载（iOS 的 QQ / 微信 WebView 有这类环境：
        // 页面照常显示，但模块脚本不执行 → 眼睛、星图全是死按钮，控制台还一声不响）。
        // 三个大依赖（拼音词典 / 二维码 / jsQR）换成 stub：那份体积留在按需分包里，
        // 兜底包只保证工牌弹层、网格⇄星图切换、筛选这些主交互能跑。
        if (existsSync(membersSrc)) {
          await esbuild({
            entryPoints: [membersSrc],
            bundle: true,
            outfile: resolve(outDir, 'members.legacy.js'),
            format: 'iife',
            target: 'es2018',
            minify: true,
            legalComments: 'none',
            logLevel: 'info',
            define: { __DEV__: String(devMode) },
            alias: {
              'pinyin-pro': resolve(rootDir, 'src/js/vendor/stub-pinyin.js'),
              'qrcode': resolve(rootDir, 'src/js/vendor/stub-qrcode.js'),
              'jsqr': resolve(rootDir, 'src/js/vendor/stub-jsqr.js'),
            },
          })
        }
        // 静态数据资产：地图 JSON 体积较大，走运行时按需请求，不打进 JS 包。
        const dataSrc = resolve(rootDir, 'src/data')
        if (existsSync(dataSrc)) {
          const dataOut = resolve(rootDir, 'templates/assets/data')
          mkdirSync(dataOut, { recursive: true })
          for (const file of readdirSync(dataSrc)) {
            if (!file.endsWith('.json')) continue
            copyFileSync(resolve(dataSrc, file), resolve(dataOut, file))
          }
        }
        // 404 页专用资源：只在错误页按需加载，不进主包。
        // 源码在 src/err404/，构建时压缩后落到 templates/assets/err404/。
        // 必须 bundle:false —— qrcode.js 是 UMD，包一层 IIFE 会把里面的 this 变成
        // undefined，window.qrcode 就挂不上，工牌二维码整块失效。
        const errDir = resolve(rootDir, 'src/err404')
        if (existsSync(errDir)) {
          const errOut = resolve(rootDir, 'templates/assets/err404')
          mkdirSync(errOut, { recursive: true })
          if (existsSync(resolve(errDir, 'err404.css'))) {
            copyFileSync(resolve(errDir, 'err404.css'), resolve(errOut, 'err404.css'))
          }
          // 插图等二进制资源直接复制（鸭子默认图 26KB，压缩收益抵不过解码成本）
          for (const file of readdirSync(errDir)) {
            if (/\.(png|jpe?g|webp|gif|svg|webm)$/i.test(file)) {
              copyFileSync(resolve(errDir, file), resolve(errOut, file))
            }
          }
          const errJs = ['qrcode.js', 'err404.js'].map((f) => resolve(errDir, f)).filter(existsSync)
          if (errJs.length) {
            await esbuild({
              entryPoints: errJs,
              outdir: errOut,
              bundle: false,
              target: 'es2018',
              minify: true,
              legalComments: 'none',
              logLevel: 'info',
            })
          }
        }
        // 分享图二维码：编码器只在生成分享图时按需加载，不进主包。
        // 与 404 页共用同一份源码；bundle:false 的原因同 err404（UMD 写法，打 IIFE 会丢 this）。
        if (existsSync(resolve(rootDir, 'src/err404/qrcode.js'))) {
          await esbuild({
            entryPoints: [resolve(rootDir, 'src/err404/qrcode.js')],
            outfile: resolve(outDir, 'qr-encoder.js'),
            bundle: false,
            target: 'es2018',
            minify: true,
            legalComments: 'none',
            logLevel: 'info',
          })
        }
        // 认证页专用样式：只在登录/注册等 gateway 页面按需加载，不进主包。
        // 源文件是手写 CSS（不经过 Tailwind），构建期原样复制到 assets/auth/。
        const authSrc = resolve(rootDir, 'src/auth')
        if (existsSync(resolve(authSrc, 'auth.css'))) {
          const authOut = resolve(rootDir, 'templates/assets/auth')
          mkdirSync(authOut, { recursive: true })
          copyFileSync(resolve(authSrc, 'auth.css'), resolve(authOut, 'auth.css'))
        }
        // 页脚样式一 / 样式三：只在选中该「页脚样式」时按条件加载。
        // 样式是手写 CSS 原样复制；脚本里有大量 DOM 拼装，走 esbuild 压一遍。
        const footerSrc = resolve(rootDir, 'src/footer')
        if (existsSync(footerSrc)) {
          const footerOut = resolve(rootDir, 'templates/assets/footer')
          mkdirSync(footerOut, { recursive: true })
          const footerJs = []
          for (const file of readdirSync(footerSrc)) {
            if (file.endsWith('.css')) {
              copyFileSync(resolve(footerSrc, file), resolve(footerOut, file))
            } else if (file.endsWith('.js')) {
              footerJs.push(resolve(footerSrc, file))
            }
          }
          if (footerJs.length) {
            await esbuild({
              entryPoints: footerJs,
              outdir: footerOut,
              bundle: false,
              target: 'es2018',
              minify: true,
              legalComments: 'none',
              logLevel: 'info',
            })
          }
        }
        // 后台主题设置页样式：只用 @import 从 settings.yaml 引一次，
        // 八组共用同一份，不经过 Tailwind，原样复制到 assets/console/。
        const consoleSrc = resolve(rootDir, 'src/console')
        if (existsSync(consoleSrc)) {
          const consoleOut = resolve(rootDir, 'templates/assets/console')
          mkdirSync(consoleOut, { recursive: true })
          for (const file of readdirSync(consoleSrc)) {
            if (!/\.(css|js)$/.test(file)) continue
            copyFileSync(resolve(consoleSrc, file), resolve(consoleOut, file))
          }
        }
        // 晚安报名页专用样式：源文件手写 CSS（不经过 Tailwind），原样复制到 assets/css/。
        // 外置后模板本体从 ~332KB 降到 ~144KB，低于 MCP Server 读取模板的 256KiB 上限。
        const gnPageSrc = resolve(rootDir, 'src/goodnight/page.css')
        if (existsSync(gnPageSrc)) {
          const cssOut = resolve(rootDir, 'templates/assets/css')
          mkdirSync(cssOut, { recursive: true })
          copyFileSync(gnPageSrc, resolve(cssOut, 'goodnight-page.css'))
        }
        writeFileSync(
          resolve(rootDir, 'templates/assets/build-info.json'),
          `${JSON.stringify({ theme: packageJson.name, version: packageJson.version, assets: ['css/main.css', 'css/page-members.css', 'css/page-claim.css', 'css/page-submit.css', 'css/page-topics.css', 'css/page-archive.css', 'css/page-post.css', 'css/goodnight-page.css', 'js/main.js', 'js/members.js', 'js/members.legacy.js', 'js/links.js', 'js/claim.js', 'js/submit.js', 'err404/err404.css', 'err404/err404.js', 'err404/foil-loop.webm', 'js/qr-encoder.js', 'auth/auth.css', 'footer/style12.css', 'footer/style12.js', 'footer/style33.css', 'footer/style33.js', 'console/console.css', 'console/console.js'] }, null, 2)}\n`,
          'utf8',
        )
        console.log('\nJS bundle completed!')
      },
    },
  ],
})
