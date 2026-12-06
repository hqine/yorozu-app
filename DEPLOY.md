# よろず社内ポータルの設定と運用

本番URLは [yorozu-app.yorozu-net7.workers.dev](https://yorozu-app.yorozu-net7.workers.dev/) です。

Cloudflare Workers Free と D1 Free を使用します。独自ドメインは不要です。WorkersのプランはFreeのままにします。

## 現在の状態と残り作業

本番Worker、D1、初期地図データ（喫煙所1,007件、トイレ9,933件、駅2,204件）、LINEのチャネルIDとLIFF ID、管理者のLINEユーザーIDと初回パスワードは設定済みです。一時プレビューは削除済みです。

1. Google CloudでGmailの読み取りと送信をそれぞれ認可し、下記のWorker Secretsを登録する。
2. ポータルの「管理者エリア → 外部連携・Gmail」で、完了報告の会社メールアドレスを保存する。
3. openrouteservice Standardの無料キーを取得し、`ORS_API_KEY` を登録する。キーなしでも直線距離で利用できる。
4. LINE実機で、リッチメニューから6画面を開けることを確認する。「今日の現場」は本人分から全件に切り替え、カレンダーは異なる月を開いて確認する。管理者の「手配」で既知のメールを1通確認し、本文や添付PDF、現場・担当・日時・メンバーを照合してから確定する。完了報告の送信は、宛先とプレビューを確認してから実行する。
5. 管理者エリアでQ&Aカテゴリ・現場情報カテゴリを作成し、実際のメンバー・現場・手配・Q&A・現場情報を下記の一括投入で登録する。

## ローカル確認

```sh
npx wrangler@4 d1 migrations apply DB --local
npx wrangler@4 dev --local
npx wrangler@4 deploy --dry-run
```

未接続時は、画面にLINE連携が未設定であると表示されます。開発用の秘密情報はGitで追跡しない `.dev.vars` に置けます。

## CloudflareとLINEの初期設定

1. ハイネのCloudflare Freeアカウントで `npx wrangler@4 login` を実行し、ブラウザで認証します。
2. `npx wrangler@4 d1 create yorozu-app` でD1を作り、返されたUUIDを `wrangler.toml` の `database_id` に設定します。すでに同名DBを作成済みの場合は既存のUUIDを使います。
3. マイグレーションと公開データの初期投入を行います。

   ```sh
   npx wrangler@4 d1 migrations apply DB --remote
   npx wrangler@4 d1 execute DB --remote --file=data/kanto-osm.sql
   npx wrangler@4 d1 execute DB --remote --file=data/taito-smoking.sql
   ```
4. LINE DevelopersのLINE LoginチャネルにLIFFアプリを登録します。エンドポイントはWorkerのHTTPS URLのルートにし、スコープに `openid` を含めます。配布前にチャネルの公開状態と登録ユーザーを確認します。
5. 下記の値をそれぞれ `npx wrangler@4 secret put 名前` で保存します。

| 名前 | 設定値 |
|---|---|
| `LINE_CHANNEL_ID` | LIFFを作成したLINE LoginチャネルのID |
| `LINE_LIFF_ID` | LIFF ID |
| `ADMIN_LINE_USER_ID` | 同じLINEプロバイダー上のハイネ本人のユーザーID |

ハイネ本人のLINE IDが照合された初回ログインで、管理者本人のメンバー行を自動登録します。実値はリポジトリに保存しません。

`npx wrangler@4 deploy` を実行し、表示されたURLをLIFFのエンドポイントに設定します。リッチメニューのリンクは順に `https://liff.line.me/<LIFF ID>/report`、`/today`、`/calendar`、`/qa`、`/sites`、`/map` です。初期管理者がLINEで本人確認し、`/admin` で他のメンバーを登録します。最初の登録後に一般ユーザーとハイネで動作を確認します。

## Gmailの認可と宛先

1. [Google Cloudコンソール](https://console.cloud.google.com/) のプロジェクトでGmail APIを有効にし、Google Auth Platformで同意画面を設定します。手配メールの読み取り用と完了報告の送信用に、用途ごとにウェブアプリのOAuthクライアントを作成します。
2. OAuthトークン取得用に [Google OAuth 2.0 Playground](https://developers.google.com/oauthplayground/) を使う場合は、各クライアントの承認済みリダイレクトURIに `https://developers.google.com/oauthplayground` を追加します。Playgroundの設定で自分のOAuthクライアントとオフラインアクセスを選び、対象のスコープ1つだけを入力して、利用するGmailアカウントで同意します。認可コードを交換し、リフレッシュトークンを取得します。読み取りと送信で別々に行います。
3. 取得した値を、それぞれ `npx wrangler@4 secret put 名前` で本番Workerに登録します。

| 用途 | Googleのスコープ | Worker Secrets |
|---|---|---|
| 手配メールの読み取り | `https://www.googleapis.com/auth/gmail.readonly` | `GMAIL_READ_CLIENT_ID`、`GMAIL_READ_CLIENT_SECRET`、`GMAIL_READ_REFRESH_TOKEN` |
| 完了報告の送信 | `https://www.googleapis.com/auth/gmail.send` | `GMAIL_SEND_CLIENT_ID`、`GMAIL_SEND_CLIENT_SECRET`、`GMAIL_SEND_REFRESH_TOKEN` |

Googleのテスト公開状態やアカウント種別によって、OAuthの認可審査やトークンの有効期限が変わります。Googleが要求する確認手続きを完了してください。実際の送信元は送信認可に使用したGmailアカウントです。

4. 管理者エリアの「Gmail・Sheets・Driveの接続設定」で送信先を保存します。「手配」のGmail取り込みは読み取り側の認可で動作します。完了報告の送信には送信側の認可と会社の宛先の両方が必要です。
5. 「手配 → Gmail手配メール取り込み」で対象メールを探し、Gmailの原文や添付PDFを開いて登録候補と比較します。抽出できない項目は手入力し、確認後に確定します。確定済みのメールIDは再登録できません。

## CSV・テキスト一括投入

管理者エリアで「メンバー」「現場」「手配」「Q&A」「現場情報」のいずれかを選び、「CSV・テキスト一括投入」を開きます。表示された見出しを使い、CSVまたはタブ区切りのテキストを貼るかファイルを指定します。1回20件までです。「登録候補を確認」で確認し、「確認した内容を登録」で反映します。現場IDやカテゴリIDは各編集画面で確認できます。

| 投入先 | 必須と参照の注意点 |
|---|---|
| メンバー | `id,name,seniority`。先輩順は小さい数が先です。 |
| 現場 | `id,name`。メンバーと現場は、手配の前に登録します。 |
| 手配 | `site_id,work_date,start_time`。登録済みの現場IDと、日付 `YYYY-MM-DD`、時刻 `HH:mm` を使用します。複数のメンバーIDは `members` 欄で `|` 区切りにします。 |
| Q&A | `question` と、確定済みの回答 `answer`。カテゴリは先に「Q&Aカテゴリ」で作成し、そのIDを使います。 |
| 現場情報 | `site_id,category_id,content`。カテゴリは先に「現場情報カテゴリ」で作成し、そのIDを使います。 `product_known` は既知が `1`、未知が `0`、空欄が不明です。 `location` と `cautions` の列を含めると、その現場の場所・注意点を更新します。 |

メンバー・現場・カテゴリを削除すると、過去の手配との関連を残したまま新規入力の選択肢から外れます。Q&Aは確定した回答があるものだけを公開します。

## 周辺マップ

背景地図はOpenStreetMapです。徒歩ルートの設定には [HeiGIT](https://account.heigit.org/) でopenrouteservice Standardの無料キーを発行し、`npx wrangler@4 secret put ORS_API_KEY` を実行して入力欄に貼り付けます。キーなしでは「徒歩ルートは未設定」と表示し、3・5・10分の選択に対応する直線距離300・500・1,000 mで絞ります。

関東1都6県の初期データはGeofabrikのOpenStreetMapスナップショットから都県境界で抽出しました。台東区の無料公衆喫煙所は区の助成対象一覧と公開CSVを照合しました。既存の同一IDは、初期投入を再実行しても維持されます。

新しいOpenStreetMapスポットを追加取得する場合は、次のコマンドでSQLを生成して確認します。Overpassの上限に当たる場合は、Geofabrikの関東PBFと `dataofjapan/land` の `japan.geojson` をダウンロードし、`osmium` と `shapely` を導入してから `python3 scripts/extract-kanto-osm.py <PBF> <都県境界GeoJSON> .wrangler/kanto-osm.json` で同じ形式に変換できます。

```sh
mkdir -p .wrangler
node scripts/fetch-osm.mjs .wrangler/kanto-osm.json
node scripts/import-osm.mjs .wrangler/kanto-osm.json .wrangler/kanto-osm.sql
npx wrangler@4 d1 execute DB --remote --file=.wrangler/kanto-osm.sql
```

Google共有リンクは読み取れる検索値や明示座標から候補を出し、登録者が確認します。短縮リンクはGoogleの許可されたホスト間で展開します。候補を特定できない `cid` のみのリンクは、住所検索・座標入力へ案内します。店名と位置が一致するOpenStreetMapの店舗データから利用できる営業時間を補完します。取得できない場合は営業時間を手入力するか、店舗リンクで確認できます。課金が発生するGoogle Places APIは使いません。

## 一時確認プレビュー

LINE経由の管理者初回設定を本番D1で確認した後、確認用Worker `yorozu-app-review` を削除しました。

## 手配メールの定期取り込み

Workers FreeのCron Trigger（`*/5 * * * *`）で、既存のGmail読み取り認可だけを使って確認します。稼働前にWorker設定で `ARRANGEMENT_MAIL_FROM` に送信元メールアドレス、`ARRANGEMENT_MAIL_SUBJECT` に件名に含める文言を設定します。両方が設定されるまで検索は動きません。有効化から約5分前以降を対象にし、過去メールを一括取得する場合は既存の手動検索を利用してください。

1. 管理者の「手配 → Gmail手配メール取り込み → 取り込み候補」を開きます。件名と本文から抽出した内容と出典が表示されます。
2. 「添付PDFを読み取る」で、既存のPDF読み取り機能を使って管理者のブラウザ内で処理します。1メールあたり3件・1件5 MBまで、既存のPDF読み取りは先頭20ページまでです。画像のみ、範囲外、未記載、内容の食い違いは要確認に残ります。
3. Gmailで原文を開き、取り込み候補を編集して「原文と照合しました」を選択し、確定します。確定済みメールは同じメールIDで再登録できません。変更・取消の候補は、既存の手配を確認して個別に処理します。

### PDFの完全自動読み取り

Workers FreeのCPU制限に合わせ、PDFの解析は常時稼働する社内PCへ分けます。WorkerがGmailを5分ごとに確認し、PCは「PDF読み取り待ち」の候補だけを専用APIで受け取り、抽出結果を候補へ返します。PCにはGmailの認可情報やD1の書き込みトークンは不要です。現場への反映には原文照合と管理者の確定操作が必要です。

1. 本番への反映が承認されたら、ローカル検証済みのマイグレーションとWorkerを公開し、読み取り用Gmail認可、送信元、件名条件を設定します。
2. PCで `npm ci` を実行します。専用のランダムなトークンを作り、権限を絞ったファイルに保存します。以下では秘密情報をGitで除外される `.env.intake` に保存します。この手順は初回のみ実行してください。

   ```sh
   umask 077
   test ! -e .env.intake && (
     printf 'ARRANGEMENT_RUNNER_URL=https://yorozu-app.yorozu-net7.workers.dev\n'
     printf 'ARRANGEMENT_RUNNER_TOKEN='
     openssl rand -hex 32
   ) > .env.intake
   ```

3. トークンのSHA-256だけをWorkerのSecret `ARRANGEMENT_RUNNER_TOKEN_HASH` に登録します。元のトークンはPCにだけ残します。

   ```sh
   node --env-file=.env.intake --input-type=module -e 'import {createHash} from "node:crypto"; process.stdout.write(createHash("sha256").update(process.env.ARRANGEMENT_RUNNER_TOKEN).digest("hex"));' | npx wrangler@4 secret put ARRANGEMENT_RUNNER_TOKEN_HASH
   ```

4. `node --env-file=.env.intake scripts/mail-intake-runner.mjs --watch` で自動処理を開始します。運用時は同じコマンドをOSのサービス管理機能に登録し、起動時に自動スタートさせます。PC停止中は候補が待ち行列に残り、再起動後に処理します。1回最大5候補・1候補最大3添付を扱い、5 MBまたは20ページを超えるPDFと画像だけのPDFは要確認になります。

本番の設定・公開とPCへの常駐登録は、この変更では行っていません。

### 匿名データで検証

Node.js 22以降と、検証用Python環境のReportLab・Pillowを使います。PDF作成用の引数は日本語グリフを持つTrueTypeフォントへのパスです。

```sh
npm ci
python3 tests/make-mail-fixtures.py .wrangler "/System/Library/Fonts/Supplemental/Arial Unicode.ttf"
node tests/mail-candidates.mjs
npx wrangler@4 d1 migrations apply DB --local --persist-to .wrangler/intake-local
npx wrangler@4 deploy --dry-run
```

検証はメモリ内SQLiteと模擬Gmail APIを使います。本番のCronやGmailを有効にせずに、正常、重複、日程変更、破損・画像のみのPDFとブラウザ処理後の候補更新を確認できます。

## 同一LINEポータル内の事務用 `/office`

既存Workerに事務用の入口を追加します。テストには独立したローカルD1と匿名化したPDFを使います。本番アカウントへのデプロイやD1のリモート操作は、以下の確認には必要ありません。

```bash
node tests/office.mjs
npx wrangler@4 d1 migrations apply DB --local --persist-to .wrangler/office-local
npx wrangler@4 deploy --dry-run
```

Chromeで画面の動作も再現する場合は、既存の匿名化PDF生成手順を実行し、テスト専用ディレクトリにPDF.js 4.10.38のnpmパッケージを展開します。以下のテストはローカルHTTPで同じモジュールを読み込み、外部Google APIとLINEを模擬します。

```bash
mkdir -p .wrangler/office-pdf-js
npm pack pdfjs-dist@4.10.38 --pack-destination .wrangler
tar -xf .wrangler/pdfjs-dist-4.10.38.tgz -C .wrangler/office-pdf-js
OFFICE_PDF_FIXTURE=.wrangler/arrangement-test.pdf node tests/office.mjs --browser
```

macOS以外では Chromeの実行ファイルを `OFFICE_CHROME` で指定します。

### 社内実機デモの接続

1. PCとスマホの両方から届く、社内限定のテスト用HTTPS環境を用意します。ローカル検証では既存の本番D1と分け、`wrangler dev --local --persist-to .wrangler/office-local` と上記のローカル移行先を揃えます。必要な設定値はテスト環境のシークレットに入れます。本番のリッチメニュー、LINE認証設定、公開共有は操作しません。
2. LINE実機で試す場合、既存と同じプロバイダー内のテスト用LIFFを用意し、エンドポイントをテスト用HTTPS環境のルートに設定します。既存ポータルと同じLINE認証を使い、`LINE_LIFF_ID`、`LINE_CHANNEL_ID`、テスト管理者の `ADMIN_LINE_USER_ID` を設定します。既存のメンバー登録手順に沿ってローカルD1にテスト利用者を登録します。`OFFICE_PAIR_KEY` は `openssl rand -hex 32` で新規生成します。接続設定は運用管理者が環境側で行い、接続状態と権限の変更は事務画面の管理者メニューから確認できます。
3. 既存の読み取り専用Gmail認可を用意し、`GMAIL_READ_CLIENT_ID`、`GMAIL_READ_CLIENT_SECRET`、`GMAIL_READ_REFRESH_TOKEN` をテスト環境に設定します。`OFFICE_GMAIL_MESSAGE_ID` は小島宛ての12/5(土)「服部、小島 手配分」1通のGmail API上のメッセージIDです。メール一覧の自動検索は事務用画面にありません。対象IDと件名で確認し、画面からの手動操作でのみ取り込みます。
4. テスト専用Googleアカウントのマイドライブに、一般的なアクセスが「制限付き」のフォルダと空のスプレッドシートを作成します。フォルダのIDを `OFFICE_TEST_DRIVE_FOLDER_ID`、シートのIDを `OFFICE_TEST_SHEET_ID` に設定します。認可アカウント自身を両方の所有者にし、組織・グループ・一般公開で共有しないでください。DriveフォルダにPDFを保存し、Sheetsの `案件` タブのA2:I2に指定の1案件を記録します。A1に以下の見出しをタブ区切りで貼り、2行目は空けておきます。

   ```text
   案件ID	メールID	件名	作業日	PDF原本参照	抽出値	修正値	確認状態	更新日時
   ```

5. Google CloudでDrive APIとSheets APIを有効化します。Gmailとは別のOAuthクライアントで、テスト専用アカウントから `https://www.googleapis.com/auth/drive` と `https://www.googleapis.com/auth/spreadsheets` のオフラインアクセスを認可します。`OFFICE_SHEETS_CLIENT_ID`、`OFFICE_SHEETS_CLIENT_SECRET`、`OFFICE_SHEETS_REFRESH_TOKEN` に設定します。既存作業用のDrive・Sheetsと分離するため、専用アカウントの所有物だけを設定してください。認証情報はチャットやGitに貼り付けないでください。

### 開き方と確認

- 管理者が `/admin` の「作業者の権限」で事務班・管理者の権限を設定します。両方の兼任が可能です。初期管理者の管理者権限は `ADMIN_LINE_USER_ID` で管理します。初期管理者が事務画面を使う場合も、自分に事務班の権限を付けます。
- `/admin` はLINE本人確認を直接経たセッションで開きます。事務用PCのQRで発行したセッションや、移行前に発行されたセッションから管理者エリアを開くと、LINE本人確認を求めます。追加パスワード用の既存データは、本番での移行とロールバック判断に備えて残しています。接続状態は `/admin` の「Gmail・Sheets・Driveの接続設定」、接続情報の更新はWorkerのシークレットで行います。
- PCで `/office` を開き、QRをスマホで読み取ります。スマホでLINE本人確認し、PCと同じ確認コードを見て承認します。QRは3分間、1回限りです。PCのセッションは既存の8時間設定を使い、権限を取り消すと既存セッションでも事務画面を開けなくなります。
- スマホではポータルの「事務作業」、またはブラウザで同じ `/office` を開きます。①で対象メールを取り込み、スマホでは「原本」「入力欄」を切り替えます。確認済み保存を押し、同じ案件IDの行で修正値と状態を確認します。原本はDriveに保存します。PDFは1メール最大3件、各5 MB以下です。文字抽出ができないPDFは要確認として残ります。
- ③「メンバー手配」の「未確定カレンダー」でデモ案件を開き、日付・依頼内容・仮割り振りを編集します。日程が決まっていない案件は下の「日程未定」に表示します。保存先はブラウザタブのセッションストレージです。「公開待ち」は事務班内の状態で、予定日とメンバーを保存すると「デモ手配を確定」で、同じタブの確定済み一覧に移せます。
- 実運用に進むときは、管理用Sheetsの同じ案件IDに手配状態と公開状態を持たせ、事務用と作業員用で読み出しを分けます。今回、③からSheets・D1への書き込み、確定済みカレンダーへの反映、LINE通知は行いません。実データの接続は①だけです。

### 小島本人限定の確定済み手配デモ

通常ポータルのメニュー「事務デモ」から開きます。対象LINEユーザーIDは `KOJIMA_DEMO_LINE_USER_ID`、1件の選定済み手配と照合に使うメール本文は `KOJIMA_DEMO_CASE` に設定します。PDF原本は公開アセット外のWorkerデータモジュールとして同じリリースに含めます。デモ画面とAPIで有効なLINEセッションおよび登録済み本人を確認します。

事務デモの「今日の現場」「カレンダー」「現場完了報告」は同じケースを表示します。通常の予定と報告APIは利用せず、送信操作は無効です。会社宛ての将来の取り込みルール・見積手順や公開APIに、この確定済みデモの処理は適用しません。

デモ専用のリリースは、稼働中のWorker・アセットに読み取り専用のデモルートとメニュー入口だけを重ねます。登録済み情報やDBスキーマの変更は不要です。非公開の取得物は `.wrangler/kojima-private`、リリースは `.wrangler/kojima-release` に置きます。`node scripts/build-kojima-demo-release.mjs` で組み立てられます。事務班・管理者の開発中の変更を同時にデプロイする場合は、別途通常リリースとして確認してください。
