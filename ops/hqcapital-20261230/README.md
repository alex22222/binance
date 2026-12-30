# HQ Capital 看板适配

线上版本 `20261228-egress-config-candidate` 包含独立登录、资产与多策略页面。本分支的本地看板只能在回环地址运行。发布时仅将此补丁应用到线上版本的独立副本，保留 Dashboard 入口、鉴权、交易控制和原有数据挂载。

在仓库根目录设置 `candidate` 为独立副本的绝对路径，仅包含原版本的代码和发布清单。复现源码改动可运行以下命令。

```sh
set -eu
repo=$(pwd)
cd "${candidate:?}"
echo '4f7b201de5530e3bb9f20ff824d54674956e5695d5ed86c8f47694180bb3b498  manifest.json' | sha256sum -c -
test ! -e src/strategy-mock-html.mjs
git -C "$repo" show 3ec0ccd155a6cdcfabe4205f32bc26095bdbeb1b:scripts/generate-strategy-dashboard.mjs > src/strategy-mock-html.mjs
git apply --check "$repo/ops/hqcapital-20261230/dashboard.patch"
git apply "$repo/ops/hqcapital-20261230/dashboard.patch"
sha256sum -c "$repo/ops/hqcapital-20261230/SHA256SUMS"
```

以上步骤只生成六个源码文件。发布前还需更新独立副本的版本信息和对应清单哈希，用原有 Dashboard 加载器验证完整性、文件权限与隔离启动。复盘页通过已登录的只读路由读取最近一次模拟，按运行编号筛选日志，不展示原始详情。飞书监控保留在原客户端。
