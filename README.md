# 五子有你 · Gomoku for Two

一款给异地情侣玩的微信五子棋小游戏。两个人有空时，可以从微信邀请卡进入同一间棋室，下一盘棋或一起解题。时间对不上时，可以把一手棋留在信箱，等对方来接。

[快速开始](#快速开始) · [微信部署与双机验收](docs/wechat-release.md) · [页面与交互说明](DESIGN.md)

## 玩法

| 入口 | 两个人可以做什么 |
| --- | --- |
| 棋室 | 配对、发约棋卡、续局和换先再战。在 15×15 棋盘上选每手 10、30、45 秒或不限时，也可以同屏双人或挑战三档人机 |
| 一起玩 | 五种 9×9 玩法都支持异地一起、同屏双人和自己练习，均不限时 |
| 信箱 | 用「棋盘来信」「最后一封信」「换边救场」「留给明天」接力一手棋，暂时没有合适棋谱也能用示例 |
| 棋谱与回忆 | 按来源和时限找普通棋谱，点棋子回到某一手、收藏或从这里重下。合作过程、暗选揭晓和来信回应另存到回忆 |

**五种 9 路玩法**

- **连心桥**有五关。两人分别补子，让两条五连在金心交会。
- **一横一竖**由一人选行、另一人选列，用交点落子，一起对付白鹭。
- **不约而同**让两人各自暗选，等双方锁定后一起揭晓。同一点会变成同心子。
- **你出我选**由落子方给出两个候选点，另一半决定这一手下在哪里。
- **八子流转**让每人只保留八颗棋，第九颗落下时移走自己最早的一颗。

## 快速开始

使用 Node.js 22 或更高版本和 npm。仓库根目录没有第三方运行依赖，离线测试无需微信账号、云环境或安装云函数依赖。

```sh
git clone git@github.com:sdutss/gomoku-for-two.git
cd gomoku-for-two
npm run setup
npm test
npm run check:pair
```

`npm run setup` 只补齐缺少的配置。`npm test` 也会先执行这一步。保留占位值即可运行规则、模拟双端、异常回执和触控测试。测试使用合成身份和内存事务，无法证明微信分享送达或真机联机成功。

### 在微信开发者工具中运行

1. 准备有开发权限的**微信小游戏**和关联的微信云开发环境。用自己的标识替换下表中的占位值。
2. 运行 `npm run check:config` 检查本地配置格式。它不会连接微信，也不会验证账号权限。
3. 用微信开发者工具导入包含 `project.config.json` 的**仓库根目录**，选择小游戏并普通编译。客户端入口为 `minigame/game.js`。
4. 首次部署需要一个名为 `duo` 的云数据库集合，权限设为「仅管理端可读写」。按[手动操作指南](docs/wechat-release.md)部署 `pair`，再用两个微信账号验证邀请和对局。已有环境先核对数据和版本。

| 生成的本地文件 | 需要填写的值 | 来源 |
| --- | --- | --- |
| `project.config.json` | `appid`，小游戏的 AppID | [工程模板](config/project.config.example.json) |
| `minigame/js/config.js` | `env`，云开发环境 ID | [云环境模板](config/cloud.example.js) |

以上文件和微信工具生成的 `project.private.config.json` 均由 Git 忽略。如导入设置不符合预期，请检查[本机工程配置的覆盖项](https://developers.weixin.qq.com/minigame/dev/devtools/projectconfig.html)。客户端只需环境标识，请勿将 AppSecret、个人凭据或云端密钥写进客户端。

## 一张邀请卡怎样开局

未配对时，邀请人可以从棋室或玩法详情发配对卡。对方申请后，两边核对同一组六位码，由邀请人确认。配对卡会保留发卡时选择的玩法和关卡。**配对完成后仍由受邀方决定何时赴约**。已配对时可以直接约棋，配对卡、普通约棋和玩法邀约各自有效 30 分钟。

客户端通过 `pair` 调用版本 4 的棋室接口。云函数从微信调用上下文取得身份，按成员关系处理棋室和棋局。当前接口无需手填 `OWNER_OPENID`。限时棋开局后切到后台仍会走钟。遇到延迟或空回执，客户端保留可信棋盘，先同步核对操作结果，避免重复提交。

配对前的同屏记录留在本机。配对期间产生的同屏记录按所属棋室排队同步。人机、互动玩法、来信和从棋谱重下的练习局不计入普通战绩。解除配对后，新棋室无法访问原来的共同对局、信件和回忆。

## 代码入口

| 路径 | 职责 |
| --- | --- |
| [minigame/game.js](minigame/game.js) → [room/app.js](minigame/js/room/app.js) | 原生微信小游戏，Canvas 渲染、触控、生命周期和棋室状态 |
| [room/room-connection.js](minigame/js/room/room-connection.js) | 处理云函数响应、能力兼容和用户提示 |
| [minigame/js/room/](minigame/js/room/) | 普通规则、人机、合作玩法、信件、本地记录与回放 |
| [cloudfunctions/pair/index.js](cloudfunctions/pair/index.js) → [room-v4.js](cloudfunctions/pair/room-v4.js) | 云函数入口、成员校验、事务与操作回执。云端依赖单独声明在 [pair/package.json](cloudfunctions/pair/package.json) |
| [test/](test/) | Node 测试，含内存数据库、模拟双端和页面触摸事件 |

客户端与云函数独立打包。修改普通规则时同步 `room/rules.js` 和 `pair/room-rules.js`，修改玩法或来信时同步两边同名的 `together-rules.js`、`letter-rules.js`。使用 `npm run check:pair` 检查三对文件并打印本地源码指纹。

```sh
# 只跑异地邀请与云函数入口
node --test test/remote-invite.test.js test/pair-entry.test.js

# 只跑触控与历史回归
node --test test/together-touch.test.js test/regression.test.js
```

提交 Git、部署云函数和发布小游戏是三个独立步骤。涉及协议变更时，先确认 `pair` 兼容线上客户端，再验收和发布新版小游戏。详见[部署、验收和排查](docs/wechat-release.md)。

第三方组件和字体说明见[开源声明](minigame/OPEN-SOURCE-NOTICES.txt)及[字体许可](minigame/images/FONT-LICENSE.txt)。
