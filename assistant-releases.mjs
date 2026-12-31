// 两个站点使用同一套命令协议，安装来源、可执行文件和登录配置分开。
export const qoderChannels = {
  'qoder-cn': { name: 'Qoder 国内版', binary: 'qoderclicn', base: 'https://static.qoder.com.cn/qoder-cli-cn' },
  qoder: { name: 'Qoder 国际版', binary: 'qodercli', base: 'https://qoder-ide.oss-accelerate.aliyuncs.com/qodercli' },
}
export const isQoder = id => typeof id === 'string' && Object.hasOwn(qoderChannels, id)

// 首次安装使用内置的官方分平台包、大小和摘要。独立 CLI 更新时再查各自的官方发布清单。
export const releases = {
  // 官方 @opencode/cli 分平台包。只提取当前架构的可执行文件，不运行 npm 安装脚本。
  'opencode-free': {
    'win32-x64': {
      version: '2.6.7', size: 131326699,
      url: 'https://registry.npmjs.org/@opencode/cli-windows-x64/-/cli-windows-x64-2.6.7.tgz',
      sha512: '19cc94ee3fb843c4965f7ba79beff5e5b864a767bcdb33020b3bdd1a61b9ccacdef0ea2a141e140ee12502d403c0b5443decd14ce775913b30e641b393242c16',
    },
    'win32-arm64': {
      version: '2.6.7', size: 124010972,
      url: 'https://registry.npmjs.org/@opencode/cli-windows-arm64/-/cli-windows-arm64-2.6.7.tgz',
      sha512: '81c449ce8e628c4cbaeee203be0f3f575acb7997c4d6f289510be692679b8c067e131924d2ac1852fdcc09137e0161991cb6a53f9a6505fade1fc4cb17d091d5',
    },
    'darwin-x64': {
      version: '2.6.7', size: 114002153,
      url: 'https://registry.npmjs.org/@opencode/cli-darwin-x64/-/cli-darwin-x64-2.6.7.tgz',
      sha512: '728d091c0f9667e0beff40d8e24b75e51e7e21508e3d62c964efe794e79fe0dc68282eb0eeaecb8eaf58ca44e941f3768dcb0d4cb51ac63175becfa2dfe6400a',
    },
    'darwin-arm64': {
      version: '2.6.7', size: 113754522,
      url: 'https://registry.npmjs.org/@opencode/cli-darwin-arm64/-/cli-darwin-arm64-2.6.7.tgz',
      sha512: '9a0014c695fb995a50472314684170dbf6d923a1a2552af9e9a082112849187441f806081bd6d9863ffebf85422130a505b5152b1bbc3d5d50e85dad58062d1f',
    },
  },
  codex: {
    'darwin-arm64': {
      version: '0.180.0', size: 147801584,
      url: 'https://registry.npmjs.org/@openai/codex/-/codex-0.180.0-darwin-arm64.tgz',
      sha512: 'd7d206f1f3469b034fa9d90ff44bac7c324a08fd627b1afe5aaa6050c4810f97d2b2d2b6e69e06fa0e30e371b5325bb6f3a3c8fa71440d6c80d5b8d5493c4024',
    },
    'darwin-x64': {
      version: '0.180.0', size: 159255419,
      url: 'https://registry.npmjs.org/@openai/codex/-/codex-0.180.0-darwin-x64.tgz',
      sha512: '01cb5ac96899d6c395402664644305cd1079784622f016a27ac6aff902d94a4c231fc6533cc45554cffd991907457bf42d876c8d8ac4afca242923cd8aa98708',
    },
    'win32-x64': {
      version: '0.180.0', size: 173135347,
      url: 'https://registry.npmjs.org/@openai/codex/-/codex-0.180.0-win32-x64.tgz',
      sha512: '77696f2fcf4f1b622a50ea05eba11e18e50ff6cc215dc5c3ae370452a7f4a04c1aea35166c61a98baa67656ba0af852caac1cd70f80c940e499c720d447ea0d1',
    },
    'win32-arm64': {
      version: '0.180.0', size: 160998024,
      url: 'https://registry.npmjs.org/@openai/codex/-/codex-0.180.0-win32-arm64.tgz',
      sha512: '5e09bfc8bfda5e8c8fdc018c3ca0867fb9f430aeacbc08c4afd2990a3a1d6c69e11124cb129c60c35dd0a2d738b30c9c6ea99154b39332f02babf8eb54e15b73',
    },
  },
  agy: {
    'darwin-arm64': {
      version: '1.6.3', size: 113038671,
      url: 'https://storage.googleapis.com/antigravity-public/antigravity-cli/1.6.3-6436761342181376/darwin-arm/cli_mac_arm64.tar.gz',
      sha512: '715a299e17b68ae6231e33f5759cc96d8f96294bee14b2774d62559e42a97e65cb9663bf8aeb79f50aaadf0277fc1a013a750a180f8fbe42e607bcf22f65e78d',
    },
    'darwin-x64': {
      version: '1.6.3', size: 121424069,
      url: 'https://storage.googleapis.com/antigravity-public/antigravity-cli/1.6.3-6436761342181376/darwin-x64/cli_mac_x64.tar.gz',
      sha512: 'ddf391a886e021effcdbeee9eabaee4650c76c6211a42c7b0031596a04fe36709b34b8a626974e2b4c832851b6f92b8d6ab4487a7eeeb896bdd5bf5f478dd4b1',
    },
    'win32-x64': {
      version: '1.6.3', size: 333421112,
      url: 'https://storage.googleapis.com/antigravity-public/antigravity-cli/1.6.3-6436761342181376/windows-x64/cli_windows_x64.exe',
      sha512: 'b9948976bc16b9afd21d15c049c57402741eabf16510ed892760c706e2474d82004bdf1f72a9adf730b9ace56e01fffd60005a4f11e00f691210c0d87d1b06f8',
    },
    'win32-arm64': {
      version: '1.6.3', size: 309665144,
      url: 'https://storage.googleapis.com/antigravity-public/antigravity-cli/1.6.3-6436761342181376/windows-arm/cli_windows_arm64.exe',
      sha512: 'b18727277d55f9572ef7772cdd2ff83689a416bf49c7a379d95178dc9c8213acc95baf802f3028d98b7e7d43afd2ce9a71d3a0d1f6223ab3adc61b2085682da4',
    },
  },
  buddy: {
    'darwin-arm64': {
      version: '2.192.0', size: 87134323,
      url: 'https://acc-1258344699.cos.accelerate.myqcloud.com/@tencent-ai/codebuddy-code/releases/download/2.192.0/codebuddy-code_Darwin_arm64.tar.gz',
      sha256: '69a2f53f0a9ed05857d5effee4949a259ea25f57b06363b6c2c42bbc4291d828',
    },
    'darwin-x64': {
      version: '2.192.0', size: 90471608,
      url: 'https://acc-1258344699.cos.accelerate.myqcloud.com/@tencent-ai/codebuddy-code/releases/download/2.192.0/codebuddy-code_Darwin_x86_64.tar.gz',
      sha256: '49c3208245baae1fa46a171d8e9f0d964b5b9399522c2a20099e814219241dce',
    },
    'win32-x64': {
      version: '2.192.0', size: 104107797,
      url: 'https://acc-1258344699.cos.accelerate.myqcloud.com/@tencent-ai/codebuddy-code/releases/download/2.192.0/codebuddy-code_Windows_x86_64.zip',
      sha256: '9a19536599d2e78b69696c21bb4cb6943cf60c3eb5883c74fbc1026d8ba411cc',
    },
  },
  'qoder-cn': {
    'win32-x64': {
      version: '1.2.8', size: 105503224,
      url: 'https://static.qoder.com.cn/qoder-cli-cn/releases/1.2.8/qoderclicn-windows-x64.zip',
      sha256: '0710d12b77d1b8359ca55ba776139ac028d5e6815e43879a3f34dc88ed78956c',
    },
    'win32-arm64': {
      version: '1.2.8', size: 92115350,
      url: 'https://static.qoder.com.cn/qoder-cli-cn/releases/1.2.8/qoderclicn-windows-arm64.zip',
      sha256: '67c7e01b8c635690cc7365e914839ebed80b205d02216ec0166161733c5451b3',
    },
    'darwin-arm64': {
      version: '1.2.8', size: 85768329,
      url: 'https://static.qoder.com.cn/qoder-cli-cn/releases/1.2.8/qoderclicn-darwin-arm64.tar.gz',
      sha256: '263e8f948e75f826ec13db43ff946df6a2a9b562fbf1cff065ea9bc57e5a2d5b',
    },
    'darwin-x64': {
      version: '1.2.8', size: 89282815,
      url: 'https://static.qoder.com.cn/qoder-cli-cn/releases/1.2.8/qoderclicn-darwin-x64.tar.gz',
      sha256: 'a7e68f65178327399b5ca025fc2b33d44ab66b678450cbb610a190f1e644bddb',
    },
  },
  qoder: {
    'win32-x64': {
      version: '1.2.7', size: 115232728,
      url: 'https://qoder-ide.oss-accelerate.aliyuncs.com/qodercli/releases/1.2.7/qodercli-windows-x64.zip',
      sha256: '7ee2ab2f3e3c71ed291aaff9e5dc85a7ac838bdaed81e979594dd3b4de2dbbc7',
    },
    'win32-arm64': {
      version: '1.2.7', size: 94022713,
      url: 'https://qoder-ide.oss-accelerate.aliyuncs.com/qodercli/releases/1.2.7/qodercli-windows-arm64.zip',
      sha256: '4f950058773063aceada2d82c870de52092a3e1a308a5ce346698ca306b8ba01',
    },
    'darwin-arm64': {
      version: '1.2.7', size: 85372827,
      url: 'https://qoder-ide.oss-accelerate.aliyuncs.com/qodercli/releases/1.2.7/qodercli-darwin-arm64.tar.gz',
      sha256: '0ac4467c930b81650107aab6853e5d857427f5cf16c904e0686aab99e6d1809f',
    },
    'darwin-x64': {
      version: '1.2.7', size: 90015181,
      url: 'https://qoder-ide.oss-accelerate.aliyuncs.com/qodercli/releases/1.2.7/qodercli-darwin-x64.tar.gz',
      sha256: 'fc421f4f92113433bc89c568fa52aef7d61c6bc96fa457db1cb7244debc0a070',
    },
  },
  doubao: {
    'win32-x64': {
      version: '2.42.1', size: 239934543,
      url: 'https://lf-flow-web-cdn.doubao.com/obj/flow-doubao/doubao_cli/2.42.1/doubao-cli-2.42.1-win-x64-signed.zip',
      sha256: '98911adf7ee42fed953727e2aced9320b2cbb166124d66de965089a6de9cc334',
      root: 'doubao-cli-2.42.1-win-x64',
    },
    'darwin-arm64': {
      version: '2.42.1', size: 69137228,
      url: 'https://lf-flow-web-cdn.doubao.com/obj/flow-doubao/doubao_cli/2.42.1/doubao-cli-2.42.1-darwin-arm64-signed-signed.tar.gz',
      sha256: '59fab1660d7cbad3d291d6b91fbaba1c9f388a1091656b770fe1a9686663c947',
      root: 'doubao-cli-2.42.1-darwin-arm64',
    },
  },
}
