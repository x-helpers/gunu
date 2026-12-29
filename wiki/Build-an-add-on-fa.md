<div dir="rtl">

ادآن می‌تواند سایت‌ها را تغییر دهد یا یک دکمه به نوار ابزار gunu اضافه کند. ادآن با جاوااسکریپت یا تایپ‌اسکریپت نوشته می‌شود و صفحه‌هایش HTML و CSS هستند. فقط یک ویرایشگر متن لازم دارید و هیچ مرحلهٔ بیلدی وجود ندارد.

هر ادآن یک فایل با پسوند <code>.xgn</code> است که همان فایل ZIP با یک پسوند دیگر است. افزونه‌های کروم و فایرفاکس دستورهای دیگری دارند و مستقیم در gunu اجرا نمی‌شوند.

## کوچک‌ترین ادآن

یک فایل کافی است. این کد را با نام <code>bigger.ts</code> ذخیره کنید:

</div>

```ts
// ==Addon==
// @name        Bigger text
// @version     1.0
// @match       *.example.com
// ==/Addon==
document.body.style.zoom = "1.2";
```

<div dir="rtl">

1. در gunu روی دکمهٔ پازل در نوار ابزار بزنید و <b>Manage add-ons</b> را انتخاب کنید.
2. دکمهٔ <b>Install from file</b> را بزنید و فایل را انتخاب کنید، یا فایل را روی صفحه رها کنید.
3. دسترسی‌هایش را ببینید و تأیید کنید. حالا <code>www.example.com</code> را باز کنید. متن بزرگ‌تر شده است.

## ادآن با دکمه

این ادآن می‌گوید خواندن یک صفحه چند دقیقه طول می‌کشد. یک پوشه به نام <code>reading-time</code> بسازید و این پنج فایل را در آن بگذارید.

</div>

`manifest.json`

```json
{
  "xgn": 1,
  "id": "reading-time",
  "name": "Reading time",
  "version": "1.0.0",
  "description": "Says how long a page takes to read.",
  "permissions": ["storage"],
  "content": [{ "matches": ["*"], "js": ["page.ts"] }],
  "popup": { "page": "popup.html", "width": 260 }
}
```

`page.ts`

```ts
// Runs in every website that `matches` names, once the page has loaded.
xgn.onMessage((message: { do: string }) => {
  if (message.do === "count") {
    const words: number = document.body.innerText.split(/\s+/).filter(Boolean).length;
    return { words };
  }
});
```

`popup.html`

```html
<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>Reading time</title>
  <link rel="stylesheet" href="popup.css">
  <script type="module" src="popup.ts"></script>
</head>
<body>
  <p id="result">…</p>
  <label>Words per minute <input id="speed" type="number" min="50" max="1000"></label>
</body>
</html>
```

`popup.css`

```css
body {
  margin: 0;
  padding: 16px;
  font: 14px/1.5 system-ui, sans-serif;
  color-scheme: light dark;
  background: light-dark(#fff, #1f2023);
  color: light-dark(#1f1f1f, #e3e3e3);
}
input { width: 70px; }
p { margin: 0 0 12px; }
```

`popup.ts`

```ts
const result = document.getElementById("result") as HTMLParagraphElement;
const speed = document.getElementById("speed") as HTMLInputElement;

speed.value = String((await xgn.storage.get("speed")) ?? 200);

async function show(): Promise<void> {
  try {
    const { words } = await xgn.tabs.send({ do: "count" });
    const minutes = Math.max(1, Math.round(words / Number(speed.value)));
    result.textContent = `${words} words, about ${minutes} min`;
    await xgn.badge(`${minutes}m`);
  } catch {
    result.textContent = "Open a website first, or reload it.";
  }
}

speed.addEventListener("change", async () => {
  await xgn.storage.set("speed", Number(speed.value));
  await show();
});

await show();
```

<div dir="rtl">

با زدن دکمه، صفحهٔ <code>popup.html</code> باز می‌شود. کد آن با <code>xgn.tabs.send</code> از کدی که در سایت اجرا می‌شود سؤال می‌کند و مقدار برگشتی <code>xgn.onMessage</code> جواب آن است. سرعت خواندن با <code>xgn.storage</code> ذخیره می‌شود و <code>xgn.badge</code> تعداد دقیقه را روی دکمه می‌نویسد.

برای آیکون، یک عکس PNG مربعی ۱۲۸ در ۱۲۸ در پوشه بگذارید و خط <code>"icon": "icon.png"</code> را به <code>manifest.json</code> اضافه کنید.

## بسته‌بندی و نصب

خود فایل‌ها را فشرده کنید، نه پوشه را، تا <code>manifest.json</code> در بالاترین سطح فایل ZIP باشد. بعد پسوند را از <code>.zip</code> به <code>.xgn</code> تغییر دهید. اگر پایتون و یک کپی از این مخزن را دارید، این دستور همین کار را می‌کند:

</div>

```sh
python Addon/pack.py path/to/reading-time
```

<div dir="rtl">

فایل آماده در پوشهٔ <code>dist</code> ساخته می‌شود و نصبش اینترنت لازم ندارد. بعد از هر تغییر، دوباره بسته‌بندی و نصب کنید. فایل جدید جای قبلی را می‌گیرد و اطلاعات ذخیره‌شده می‌ماند. سایت‌هایی را که باز هستند یک بار تازه‌سازی کنید تا کد جدید را بگیرند.

## فیلدهای manifest.json

| فیلد | توضیح |
| --- | --- |
| <code>xgn</code> | نسخهٔ این قالب. همیشه <code>1</code> است. |
| <code>id</code> | ۳ تا ۴۸ حرف کوچک انگلیسی، رقم یا خط تیره. دو فایل با یک <code>id</code> نسخه‌های یک ادآن هستند. |
| <code>name</code> و <code>version</code> | لازم هستند. نسخه حداکثر چهار عدد دارد، مثل <code>1.2.3</code>. |
| <code>description</code>، <code>author</code>، <code>homepage</code> | به کاربر نشان داده می‌شوند. |
| <code>icon</code> | یک فایل PNG. |
| <code>permissions</code> | دسترسی‌ها: <code>storage</code>، <code>tabs</code>، <code>proxy</code> و <code>session</code>. |
| <code>hosts</code> | سرورهایی که <code>xgn.fetch</code> اجازه دارد از آن‌ها بپرسد. |
| <code>content</code> | کدها (<code>js</code>) و استایل‌ها (<code>css</code>) برای سایت‌های <code>matches</code>، به‌جز سایت‌های <code>exclude</code>. |
| <code>popup</code> | پنل زیر دکمه و عرض آن. |
| <code>options</code> | صفحهٔ تنظیمات که در یک تب باز می‌شود. |

فقط دسترسی‌هایی را بخواهید که لازم دارید، چون کاربر قبل از نصب همه را می‌بیند.

## دستورهای xgn

| دستور | کار | دسترسی لازم |
| --- | --- | --- |
| <code>xgn.storage</code> | ذخیرهٔ اطلاعات، تا ۱ مگابایت | <code>storage</code> |
| <code>xgn.fetch</code> | درخواست به یک سرور با https و بدون کوکی | نام سرور در <code>hosts</code> |
| <code>xgn.onMessage</code> | جواب دادن به پیام‌ها | |
| <code>xgn.openOptions</code> | باز کردن صفحهٔ تنظیمات | |
| <code>xgn.tabs.send</code> * | پیام به کد ادآن در سایت جلوی کاربر | |
| <code>xgn.tabs.open</code> * | باز کردن یک آدرس | |
| <code>xgn.tabs.current</code> و <code>reload</code> * | آدرس و عنوان سایت، و تازه‌سازی آن | <code>tabs</code> |
| <code>xgn.badge</code> * | حداکثر چهار حرف روی دکمه | |
| <code>xgn.proxy</code> * | خواندن و تغییر پروکسی | <code>proxy</code> |
| <code>xgn.session</code> و <code>xgn.copySecret</code> * | نگه داشتن رمز و کلید فقط در حافظه، و کپی امن | <code>session</code> |
| <code>xgn.close</code> * | بستن پنل | |

دستورهای ستاره‌دار فقط در صفحه‌های خود ادآن (پنل و تنظیمات) کار می‌کنند. فایل <a href="https://github.com/x-helpers/gunu/blob/@@REF@@/docs/xgn.d.ts">xgn.d.ts</a> را کنار کدهایتان بگذارید تا ویرایشگر همهٔ این‌ها را کامل و بررسی کند.

## نکته‌های مهم

- کدهای داخل سایت بعد از بارگذاری صفحه اجرا می‌شوند. خود صفحه را می‌بینند ولی متغیرهای آن را نه، و نمی‌توانند <code>import</code> کنند.
- کد پس‌زمینه وجود ندارد. برای همین ادآن‌ها مرورگر را کند نمی‌کنند. هر چیزی که باید بماند را در <code>xgn.storage</code> ذخیره کنید.
- صفحه‌های ادآن چیزی از اینترنت بارگذاری نمی‌کنند. همه چیز باید داخل بسته باشد. کد داخل خود HTML هم اجرا نمی‌شود و باید در فایل جدا باشد.
- gunu نوع‌های تایپ‌اسکریپت را هنگام نصب حذف می‌کند ولی درستی آن‌ها را بررسی نمی‌کند.
- حجم بسته حداکثر ۸ مگابایت است و نام فایل‌ها باید با حروف انگلیسی باشد.
- در پنجرهٔ خصوصی ادآن‌ها اجرا نمی‌شوند. فقط پروکسی انتخاب‌شده آنجا هم اعمال می‌شود.

## نمونه‌ها

پوشهٔ <a href="https://github.com/x-helpers/gunu/tree/@@REF@@/Addon">Addon</a> بیست و دو ادآن دارد که می‌توانید آن‌ها را کپی کنید و تغییر دهید. نسخهٔ آماده‌شان در هر <a href="https://github.com/x-helpers/gunu/releases">ریلیز</a> در فایلی است که نامش به <code>addons.zip</code> ختم می‌شود. برای شروع این‌ها خوب هستند:

- <a href="https://github.com/x-helpers/gunu/tree/@@REF@@/Addon/translate">Translate</a>: ترجمهٔ صفحه و متن انتخاب‌شده. نمونهٔ خوبی برای کد داخل سایت، <code>xgn.fetch</code> و پیام‌ها است.
- <a href="https://github.com/x-helpers/gunu/tree/@@REF@@/Addon/proxy-switch">Proxy Switch</a>: عوض کردن پروکسی. نمونهٔ خوبی برای صفحهٔ تنظیمات، <code>xgn.proxy</code> و <code>import</code> است.
- <a href="https://github.com/x-helpers/gunu/tree/@@REF@@/Addon/quick-notes">Quick Notes</a>: ساده‌ترین پنل مفید، فقط با <code>xgn.storage</code> و بدون کد داخل سایت.
- <a href="https://github.com/x-helpers/gunu/tree/@@REF@@/Addon/lights-off">Lights Off</a>: نشان می‌دهد چطور چیزی از خودتان روی صفحه بگذارید که استایل سایت خرابش نکند.

## انتشار ادآن

هنوز فروشگاهی وجود ندارد. فایل <code>.xgn</code> را برای بقیه بفرستید تا از بخش <b>Manage add-ons</b> نصبش کنند. با هر تغییر، عدد <code>version</code> را بالا ببرید. توضیح کامل‌تر در <a href="https://github.com/x-helpers/gunu/blob/@@REF@@/docs/addons.md">مرجع ادآن‌ها</a> است.

</div>
