# Spark Edge - תוכנית אב לשדרוג: הדרך לאפליקציית הרצת המודלים המקומיים הטובה בעולם

| פרט | ערך |
| --- | --- |
| תאריך | 2026-11-23 |
| עדכון אחרון | 2026-12-07: סדר עבודה בגלים לגרסה 0.6 (15.2), ממצאים שאומתו בבדיקות החוזה, ותיקונים ל-F7 ול-A-09 לפי הקוד העדכני של llama.cpp. גל 2 בוצע: ברירת מחדל אחת לצ'אט ולסוכנים במקום פרופיל נפרד (9.1), וגל 3.1 נוסף לשכבת דיסק במטמון (9.3) |
| גרסת מוצר שנבדקה | `0.5.0-alpha` (קובץ `VERSION`), כולל שינויים מקומיים שלא נשמרו ב-commit (41 קבצים). הממצאים שסומנו "אומת" נבדקו שוב על `0.5.1-alpha` |
| בסיס llama.cpp | `225a5345bbb0e0c70859af5441ba922beb666fcf` (קובץ `UPSTREAM_BASE.txt`). מאז עודכן ל-`7258196bf` |
| סוג המסמך | תוכנית תכנון ומימוש. בזמן הכתיבה לא בוצע שינוי קוד |
| מעקב ביצוע | [UPGRADE_PROGRESS.md](UPGRADE_PROGRESS.md): סטטוס כל גל ופריט, ומה נמדד |
| קהל יעד | המפתח הראשי, וסוכני קוד (Claude Code / Codex) שיבצעו משימות מתוך המסמך |
| מסמכים קשורים | [PERFORMANCE_ACCELERATION_ACTION_PLAN.md](PERFORMANCE_ACCELERATION_ACTION_PLAN.md), [NEXT_SESSION.md](NEXT_SESSION.md), [PROJECT_MAP.md](PROJECT_MAP.md), [INTEGRATIONS.md](INTEGRATIONS.md), [ENGINE_UPGRADES.md](ENGINE_UPGRADES.md) |

---

## איך לקרוא את המסמך

המסמך ארוך בכוונה. הוא בנוי כך שאפשר לקרוא רק את מה שצריך:

| אם אתה רוצה... | קרא את |
| --- | --- |
| להבין בחמש דקות מה צריך לעשות | פרק 1 (תקציר מנהלים) ופרק 15 (מפת דרכים) |
| לדעת מה שבור או מסוכן עכשיו | פרק 3.4 (ממצאים קריטיים) ונספח א' |
| להבין איפה המתחרים טובים מאיתנו | פרק 4 |
| לתת לסוכן משימת מימוש | פרקים 6 עד 14 (כל פריט כולל קבצים, שלבים ותנאי קבלה) ופרק 18 (Backlog) |
| לתכנן גרסה | פרק 15 ופרק 16 |

מוסכמות:

- **P0** = קריטי, חוסם אמינות או אינטגרציה עם סוכנים. **P1** = חשוב מאוד, הגרסה הבאה. **P2** = חשוב, בטווח הבינוני. **P3** = חזון או מחקר.
- **מאמץ**: S (עד יומיים), M (עד שבוע), L (2 עד 4 שבועות), XL (חודש ומעלה).
- הפניות לקבצים הן יחסיות לשורש המאגר. מספרי שורות נכונים לתאריך המסמך.
- כל טענה על ביצועים שלא נמדדה מסומנת כהשערה. המסמך ממשיך את המשמעת של הפרויקט: אין להכריז על שיפור לפני מדידה חוזרת ומבוקרת.
- כל פריט שמשנה את חישוב המודל (הפלת מומחים, קיצור top-k, כימות אגרסיבי) שייך למסלול "מסחר באיכות" נפרד ומסומן במפורש. ברירת המחדל נשארת ללא אובדן איכות.

---

## תוכן עניינים

1. [תקציר מנהלים](#1-תקציר-מנהלים)
2. [מתודולוגיה ומקורות](#2-מתודולוגיה-ומקורות)
3. [ניתוח המצב הקיים](#3-ניתוח-המצב-הקיים)
4. [ניתוח מתחרים והשוואת מימושים](#4-ניתוח-מתחרים-והשוואת-מימושים)
5. [חזון, עקרונות ומדדי צפון](#5-חזון-עקרונות-ומדדי-צפון)
6. [ציר 1: יציבות ואמינות](#6-ציר-1-יציבות-ואמינות)
7. [ציר 2: ניהול שגיאות, לוגים ותצפיתיות](#7-ציר-2-ניהול-שגיאות-לוגים-ותצפיתיות)
8. [ציר 3: מהירות הסקה ויעילות עיבוד](#8-ציר-3-מהירות-הסקה-ויעילות-עיבוד)
9. [ציר 4: API, מטמון וסוכנים (Claude Code, Codex, OpenClaw, SmartiAI ועוד)](#9-ציר-4-api-מטמון-וסוכנים)
10. [ציר 5: MCP, כלים ותוספים](#10-ציר-5-mcp-כלים-ותוספים)
11. [ציר 6: עיצוב וחוויית משתמש](#11-ציר-6-עיצוב-וחוויית-משתמש)
12. [ציר 7: ספריית מודלים, הורדות וחומרה](#12-ציר-7-ספריית-מודלים-הורדות-וחומרה)
13. [ציר 8: אבטחה, פרטיות, הנדסה ושחרור גרסאות](#13-ציר-8-אבטחה-פרטיות-הנדסה-ושחרור-גרסאות)
14. [ציר 9: יכולות חדשות שלא ביקשת](#14-ציר-9-יכולות-חדשות-שלא-ביקשת)
15. [מפת דרכים וגרסאות](#15-מפת-דרכים-וגרסאות)
16. [מדדי הצלחה ושערי איכות](#16-מדדי-הצלחה-ושערי-איכות)
17. [סיכונים והחלטות פתוחות](#17-סיכונים-והחלטות-פתוחות)
18. [Backlog מלא](#18-backlog-מלא)
19. [נספחים](#19-נספחים)

---

## 1. תקציר מנהלים

### 1.1 השורה התחתונה

ל-Spark Edge יש יתרון טכנולוגי אמיתי שאין לאף מתחרה מרכזי: **הזרמת מומחי MoE מה-SSD בצורה מדויקת וללא אובדן איכות**, עם מטמון מוגבל, I/O ישיר, חפיפת חישוב וקריאה, MTP ותצוגת טלמטריה. LM Studio, Ollama ו-Jan יודעים להעביר מומחים ל-RAM או ל-CPU, אבל אף אחד מהם לא נבנה כדי להריץ מודל של 35B עד 100B ומעלה על מחשב נייד עם 16GB RAM בלי לוותר על משקלים.

החולשה של Spark Edge איננה המנוע. החולשה היא **כל מה שמסביב למנוע**: שכבת ה-API שמחברת סוכנים, ניהול המטמון לבקשות חוזרות, עמידות לתקלות, תצפיתיות, MCP, חוויית גילוי המודלים, והליטוש. בתחומים האלה המתחרים מקדימים בשנה עד שנתיים. החדשות הטובות: רוב היכולות החסרות כבר קיימות ב-llama.cpp שבתוך המאגר, ופשוט לא מופעלות או לא מחווטות.

### 1.2 עשרת הצעדים בעלי ההשפעה הגדולה ביותר

| # | צעד | למה זה קריטי | עדיפות |
| --- | --- | --- | --- |
| 1 | **לתקן את שכבת ה-proxy של המנהל**: לא להחזיק נעילה גלובלית לאורך בקשה, להחזיר קודי HTTP נכונים ומעטפות שגיאה לפי סוג ה-API | היום בקשה לא-זורמת אחת חוסמת את כל הבקשות האחרות עד סיומה, וכל שגיאה חוזרת כ-400. סוכנים לא יודעים מתי לנסות שוב | P0 |
| 2 | **להפעיל מטמון פרומפטים (cache-ram) עם תקציב**, לשמור KV של פרומפט מערכת על ה-SSD, ולנתב שיחות לאותו slot | Claude Code ו-SmartiAI שולחים 15 עד 40 אלף טוקנים של פרומפט מערכת וכלים בכל בקשה. בחומרה חלשה זה דקות של prefill בכל פעם. כיום `cache_ram_mib = 0` | P0 |
| 3 | **לתקן את מחבר Claude Code** לפי מה שהוכח אצל Ollama: `CLAUDE_CODE_ATTRIBUTION_HEADER=0`, ריקון `ANTHROPIC_API_KEY`, חלון הקשר ודחיסה אוטומטית, ניתוב בתוך התהליך בלבד | הכותרת המשתנה בפרומפט המערכת שוברת את מטמון ה-KV בכל בקשה. הגדרת שני משתני אימות יוצרת התנגשות | P0 |
| 4 | **פרופיל "סוכנים" ייעודי**: הקשר של 32K עד 128K, context shift כבוי, KV מכומת אופציונלי, slot נוסף או מודל עזר קטן לבקשות רקע | ברירת המחדל היום היא הקשר של 8192 ו-context shift פעיל. זה לא מספיק לסוכן קוד ומשחית היסטוריית כלים | P0 |
| 5 | **מפקח תהליכים (supervisor)**: זיהוי קריסה, הפעלה מחדש עם backoff, החזרת המודל שנטען, כיבוי מסודר, dump מקומי | היום עצירה היא `TerminateJobObject` ואין התאוששות אוטומטית | P0 |
| 6 | **לוגים מובנים ומעקב בקשות**: JSON Lines, request-id, ציר זמן לכל בקשה (תור, טעינה, prefill, MTP, decode), קודי שגיאה עם הסבר בעברית | בלי זה אי אפשר לאבחן "חיכיתי דקה" ואי אפשר לשפר ביצועים | P0 |
| 7 | **מארח MCP מרכזי במנהל**: `mcp.json` בפורמט הסטנדרטי, stdio ו-HTTP, bun/uv מצורפים, OAuth, אישורי כלים, קיצוץ פלט | היום MCP קיים רק בצד הדפדפן (HTTP/SSE/WS). שרתי stdio, שהם רוב האקוסיסטם, לא נתמכים מהממשק | P1 |
| 8 | **שכבות תאימות API**: Anthropic מלא (כולל מעטפת שגיאות ו-usage של מטמון), OpenAI Responses כולל `/v1/responses/compact`, אמולציית Ollama ואמולציית REST של LM Studio | כך כל אפליקציה שנכתבה ל-Ollama או ל-LM Studio, כולל SmartiAI, תעבוד עם Spark Edge בלי שינוי | P1 |
| 9 | **מרכז "הפעלת סוכן" (Launch Hub)**: Claude Code, Claude Desktop, Codex CLI ו-App, OpenClaw, OpenCode, Cline, Continue, VS Code, SmartiAI ועוד, עם בדיקת סבב כלים אמיתי | `ollama launch` הוא היום הסטנדרט. ל-Spark Edge יש בסיס טוב (connections) אבל רק 4 מחברים ובלי אימות | P1 |
| 10 | **מנוע: סגירת צוואר הבקבוק בנתיב החם** (אירועי Windows, LRU בזמן קבוע, מאגר בקשות I/O, IOCP), מצב prefill שקורא שכבה שלמה ברצף, ומתכנן שלוש-שכבות VRAM/RAM/SSD | זה היתרון התחרותי. חלק גדול מהעבודה כבר מופה ב-PERFORMANCE_ACCELERATION_ACTION_PLAN ועדיין לא בוצע | P1 |

### 1.3 מה יבדיל את Spark Edge מכולם

1. **"כל מודל, על כל מחשב"**: מתכנן אוטומטי שמחליט לבד מה יושב ב-VRAM, מה ב-RAM ומה נקרא מה-SSD, עם הערכת מהירות לפני ההורדה.
2. **"סוכן קוד על לפטופ"**: KV פרסיסטנטי על ה-SSD לפרומפטי מערכת של סוכנים. הפעלה חוזרת של Claude Code על מודל 35B תתחיל בשניות במקום בדקות.
3. **"מצב לילה"**: תור עבודות אצווה (תואם OpenAI Batch API) שרץ כשהמחשב פנוי. זה הופך חומרה חלשה לשימושית למשימות כבדות.
4. **עברית ו-RTL ברמה הגבוהה בעולם**, כולל דיבור, הקראה, ייצוא מסמכים והמלצות על מודלים יעילים בעברית.
5. **שקיפות מלאה**: כל בקשה מראה למה היא הייתה איטית, כמה מה-SSD נקרא, כמה מהמטמון נחסך, ומה ההמלצה לשיפור.

---

## 2. מתודולוגיה ומקורות

### 2.1 מה נבדק במאגר

- כל מסמכי `docs/` הייחודיים ל-Spark Edge, כולל תוכנית ההאצה הקיימת, דוח הרענון, חקירת ההשהיה, תוכנית WebView2 ומסמך האינטגרציות.
- המנהל ב-`tools/sparkmoe/`: `sparkmoe.cpp` (2779 שורות), `http-facade.cpp`, `connections.cpp`, `downloads.cpp`, `engine-packages.cpp`, `model-library.cpp`, `desktop-window.cpp`.
- מנוע ההזרמה ב-`src/moe-paging/` (מטמון, I/O לכל פלטפורמה, readiness, row-stream, זיכרון).
- השרת של llama.cpp ב-`tools/server/` כפי שהוא בבסיס הנוכחי: נתיבים, MCP בצד שרת, כלים מובנים, streams, Router ותזמון.
- ממשק Svelte ב-`tools/ui/`: עמוד Spark Edge, שירות MCP בצד לקוח, stores של agentic ו-chat, קובץ התרגום.
- תהליכי CI ייעודיים: `.github/workflows/sparkmoe-ci.yml`, `sparkmoe-release.yml`.

### 2.2 מתחרים שנבדקו

| מוצר | מה נבדק בפועל | גרסה |
| --- | --- | --- |
| LM Studio | התקנה מקומית: מבנה `~/.cache/lm-studio`, `settings.json`, `http-server-config.json`, רשימת שרתי `mcp.json` (רק שמות וסוג), חבילות backends ו-frameworks, `lms --help`, והיומן הציבורי והבלוג | 0.4.28 מותקן, יומן עד "Bionic" 1.2.2 |
| Ollama | שכפול רדוד של הקוד: `cmd/launch/*` (מחברי סוכנים), `server/routes.go`, `server/responses_compact.go`, `server/inference_request_log.go` | commit `318ee28` מ-2026-11-22, גרסה v0.40.17 |
| Jan | שכפול רדוד: `src-tauri/src/core/mcp/*`, `core/agent/*` (כולל `prefix_stability.rs`), `core/server/proxy.rs` | commit `49a84bd` מ-2026-11-18, גרסה v0.8.8 |
| llama-swap | שכפול רדוד: סכמת התצורה ב-`internal/config`, מודולים פנימיים, יומן שינויים | v275 מ-2026-11-20 |
| KoboldCpp | הערות שחרור אחרונות | 1.125.1 |
| Lemonade (AMD) | הערות שחרור אחרונות | 2026.47 / 2026.48 |
| SmartiAI (האפליקציה שלך) | `smarti/agent/local_streaming.py`, `lmstudio_prediction.py`, ברירות מחדל ב-`config.py` | מאגר מקומי |
| OpenClaw | התיעוד המצורף לחבילה: `docs/gateway/local-models.md` | 2026.2.15 מותקן |
| מנועי מחקר | Colibri, BigMoeOnEdge, MoE-Infinity, KTransformers, ik_llama.cpp, כפי שתועדו בתוכנית ההאצה הקיימת | לפי המסמך הקיים |

### 2.3 גבולות הבדיקה

- לא הורץ אף מודל ולא בוצעה מדידת ביצועים חדשה. המחשב המקומי (16GB RAM) עלול להריץ את שרת Qwen של המשתמש, ותיעוד הפרויקט אוסר להפעיל מודל גדול נוסף במקביל.
- לא נבדק התנהגות בפועל מול Claude Code, Codex או OpenClaw. ממצאי האינטגרציה מבוססים על קריאת קוד, על המימוש של Ollama ועל תיעוד.
- שמות משתני סביבה של Claude Code משתנים בין גרסאות. הרשימה בנספח ג' נלקחה מהקוד העדכני של Ollama (נובמבר 2026) ויש לאמת אותה מול הגרסה המותקנת לפני מימוש.

---

## 3. ניתוח המצב הקיים

### 3.1 ארכיטקטורה בפועל

```mermaid
flowchart TB
    subgraph Desktop["SparkMoE.exe - מנהל (פורט 18080)"]
        W["חלון WebView2<br/>desktop-window.cpp"]
        T["אייקון מגש<br/>notification_area"]
        M["API ניהול /api/*<br/>הגדרות, ספרייה, לוגים, הורדות, מנועים, חיבורים"]
        P["Proxy היסק<br/>/v1/* , /v1/messages<br/>http-facade.cpp"]
        UI["נכסי ממשק Svelte מוטמעים"]
    end
    subgraph Router["llama-server במצב Router (פורט 8080)"]
        R["ניהול מודלים, models-max, preset INI"]
        C1["תהליך מודל 1<br/>libllama + moe-paging"]
        C2["תהליך מודל 2"]
    end
    Agents["סוכנים: Claude Code, Codex, OpenCode, SmartiAI"] --> P
    W --> UI
    W --> M
    W --> P
    P --> R
    M -->|כותב model-profiles.ini| R
    R --> C1
    R --> C2
    C1 --> SSD[("קבצי GGUF על SSD")]
```

נקודות חשובות:

1. המנהל הוא נקודת הכניסה היחידה, בפורט יציב 18080. גם הממשק וגם הסוכנים מדברים איתו.
2. המנהל לא מבצע היסק. הוא מתרגם הגדרות לקובץ preset של ה-Router ומעביר בקשות.
3. כל מודל רץ בתהליך נפרד שה-Router מנהל. זה טוב לבידוד קריסות.
4. ההגדרות מחולקות נכון: הגדרות תהליך (הקשר, paging, MTP) שמורות בפרופיל, והגדרות בקשה (sampling, כלים, חשיבה) עוברות בבקשה.

### 3.2 חוזקות שצריך לשמר

| חוזקה | למה היא נדירה | איפה |
| --- | --- | --- |
| הזרמת מומחים מדויקת, ללא החלפה או הפלה | המתחרים מעבירים מומחים ל-CPU אבל לא מזרימים מהדיסק עם מטמון מוגבל | `src/moe-paging/` |
| מטמון היברידי עם שינוי גודל בזמן ריצה | אין מקבילה במוצרים צרכניים | `moe-cache.cpp`, `POST /sparkmoe/v1/paging/cache` |
| I/O ישיר עם חזרה אוטומטית ל-buffered, כולל נתיבים בעברית | עבודה זהירה ונדירה | `moe-io-aligned.cpp`, `moe-io-windows.cpp` |
| חפיפת חישוב וקריאה ברמת מומחה בודד | מחקרי, כמעט לא קיים במוצרים | `moe-readiness.*` |
| MTP עם מטמון נפרד ל-draft | מתקדם | `common/speculative.cpp` + שילוב |
| מבחני שוויון logits מלאים | משמעת הנדסית ברמה גבוהה | `tests/test-moe-regression.cpp` |
| מעטפת WebView2 נייטיב קלה, בלי Electron | צריכת זיכרון נמוכה, קריטי לחומרה חלשה | `desktop-window.cpp` |
| חבילות מנוע עם אימות SHA-256 ונפילה למנוע קודם | דומה ל-runtime packs של LM Studio | `engine-packages.cpp` |
| ספריית מודלים עם מזהים יציבים ששורדים שינוי שם | חוויית משתמש טובה | `model-library.cpp` |
| שמירת הגדרות אטומית, הגירת סכמה, הגנה מגרסה חדשה | אמינות | `save_config_locked`, `load_config` |
| עברית ו-RTL כברירת מחדל | אף מתחרה לא מתעדף עברית | `tools/ui/src/lib/i18n/he.json` |
| אין טלמטריה, האזנה ל-loopback בלבד | פרטיות | המנהל וה-Router |
| מלאי patch-ים ל-upstream ובדיקת סחיפה | מאפשר להתעדכן מ-llama.cpp | `scripts/sparkmoe-upstream.py`, `config/upstream-integration.json` |

### 3.3 מפת החובות הטכניים

| תחום | מצב | השפעה |
| --- | --- | --- |
| גודל קובץ המנהל | `sparkmoe.cpp` הוא 2779 שורות שמכילות מצב, תצורה, proxy, מגש, המלצות, לוגים ו-API | קשה לבדוק, קשה לשנות בבטחה |
| עמוד Spark Edge בממשק | `routes/sparkmoe/+page.svelte` הוא 928 שורות | קשה לתחזק ולבדוק |
| CHANGELOG | נעצר ב-0.2.0 בעוד המוצר ב-0.5.0 | משתמשים לא יודעים מה השתנה |
| בדיקות GPU ו-Linux | מוגדרות אבל לא הורצו על חומרה אמיתית | אסור לפרסם תמיכה |
| חתימת קוד | אין תעודה | SmartScreen יזהיר כל משתמש חדש |
| עדכון אוטומטי לאפליקציה | קיים רק למנועים | משתמשים יישארו בגרסאות ישנות |
| קבצי לוג ושאריות build בשורש המאגר | עשרות קבצי `*.log` ותיקיות `build-*` | רעש, סיכון להעלאה בטעות (מכוסה ב-.gitignore, אבל מבלבל) |

### 3.4 ממצאים קריטיים (P0)

כל ממצא כולל מיקום בקוד, תרחיש כשל, והפניה לפריט המימוש.

#### F1. נעילה גלובלית מוחזקת לאורך בקשות היסק

- **מיקום**: [tools/sparkmoe/sparkmoe.cpp:2605](../tools/sparkmoe/sparkmoe.cpp#L2605) - `if (generation || control) operation.lock();`
- **מה קורה**: כל בקשת יצירה נועלת את `operation_mutex`. הנעילה משתחררת רק כשהפונקציה חוזרת, כלומר אחרי ש-`proxy_request` קיבל את כותרות התשובה. בבקשה זורמת הכותרות מגיעות מהר. **בבקשה לא-זורמת הכותרות מגיעות רק בסוף היצירה**, ולכן כל בקשה אחרת, כולל טעינת מודל וכולל בקשות זורמות, ממתינה.
- **בנוסף**: `prepare_model` רץ תחת אותה נעילה וממתין עד 120 שניות לטעינה. בזמן טעינה איטית מה-SSD אף בקשה לא מתקדמת, גם לא בקשה למודל אחר שכבר טעון.
- **תרחיש**: SmartiAI שולח בקשת כותרת לא-זורמת, ובמקביל Claude Code שולח בקשה זורמת. Claude Code תקוע עד שהכותרת מסתיימת. ב-OpenClaw, שמחזיק heartbeat וערוצים במקביל, זה נראה כמו "קפיאה".
- **אומת** (2026-12-07): בבדיקת החוזה `test_long_request_does_not_block_other_model`, בקשה קצרה למודל אחר שכבר טעון חיכתה עד שבקשה לא-זורמת של 4 עד 7 שניות הסתיימה.
- **תיקון**: ראו 6.2 ו-9.2.

#### F2. זמן קריאה קבוע של 600 שניות בבקשות לא-זורמות

- **מיקום**: [tools/sparkmoe/http-facade.cpp:43](../tools/sparkmoe/http-facade.cpp#L43) - `client.set_read_timeout(600);`
- **מה קורה**: בבקשה זורמת, השרת של llama.cpp שולח ping כל 30 שניות (`--sse-ping-interval`, ברירת מחדל 30), ולכן החיבור נשאר חי. בבקשה לא-זורמת אין ping. prefill של 30 אלף טוקנים בקצב 20 טוקנים לשנייה לוקח 25 דקות, והבקשה נכשלת אחרי 10 דקות.
- **אומת** (2026-12-07): נכון לבקשות לא-זורמות. בזרם llama-server שולח כותרות כש-prefill מתחיל, ולכן ה-ping מכסה גם prefill ארוך. אבל זרם שממתין בתור ל-slot לא מקבל כלום עד שהוא נכנס. בנוסף, ל-Router יש `--timeout` משלו של 3600 שניות בדרך אל מופע המודל.
- **תיקון**: זמן המתנה שתלוי בסוג הבקשה, keepalive לבקשות לא-זורמות, ושגיאה מפורשת במקום ניתוק. ראו 9.5.

#### F3. מטמון הפרומפטים כבוי

- **מיקום**: [tools/sparkmoe/sparkmoe.cpp:105](../tools/sparkmoe/sparkmoe.cpp#L105) - `int cache_ram_mib = 0;` ונכתב ל-preset בשורה 586.
- **מה קורה**: ברירת המחדל של llama.cpp היא 8192MiB. Spark Edge מכבה אותה לגמרי. כך כשסוכן פותח שיחה חדשה, או כשבקשת רקע תפסה את ה-slot, הפרומפט המשותף מחושב מחדש.
- **למה זה גרוע במיוחד ב-Spark Edge**: מודל מוזרם מה-SSD עושה prefill לאט, ולכן כל טוקן שנחסך שווה הרבה יותר מאשר במודל שיושב ב-VRAM.
- **הסיבה המקורית** (לפי תוכנית ההאצה, סעיף 6.2): תחרות על RAM מול מטמון המומחים. **התיקון הנכון הוא תקציב משותף**, לא כיבוי. ראו 9.3.
- **אומת** (2026-12-07): מול Qwen3.5-2B עם פרומפט מערכת וכלים של 1282 טוקנים, בקשה חוזרת קיבלה 1278 טוקנים מהמטמון. אבל אחרי בקשת רקע אחת עם פרומפט אחר נשארו 0 טוקנים, והחישוב מחדש לקח כ-14 שניות. במודל היברידי (Qwen3.5, Qwen3.6) גם הקידומת המשותפת הקצרה אובדת, כי אין checkpoint במיקום שלה. במודל של 35B שמוזרם מה-SSD המחיר הוא דקות לכל בקשת רקע.

#### F4. Context shift פעיל כברירת מחדל

- **מיקום**: [tools/sparkmoe/sparkmoe.cpp:108](../tools/sparkmoe/sparkmoe.cpp#L108) - `bool context_shift = true;`
- **מה קורה**: ב-llama.cpp ברירת המחדל היא כבוי. Spark Edge מדליק. כשההקשר מתמלא, השרת זורק בשקט חלק מאמצע השיחה. בצ'אט פשוט זה נסבל. **בסוכן זה הרסני**: קריאות כלים ותוצאותיהן נעלמות, והמודל מתחיל להזות. סוכן היה מעדיף לקבל שגיאת `context_length_exceeded` ולהפעיל דחיסה בעצמו.
- **תיקון**: כבוי בפרופילי סוכנים, ושגיאה תקנית. ראו 9.8.

#### F5. הקשר ברירת מחדל קטן מדי לסוכנים

- **מיקום**: [tools/sparkmoe/sparkmoe.cpp:100](../tools/sparkmoe/sparkmoe.cpp#L100) (`ctx_size = 8192`) וההמלצה האוטומטית חוסמת ב-8192: [sparkmoe.cpp:888](../tools/sparkmoe/sparkmoe.cpp#L888).
- **מה קורה**: פרומפט המערכת והכלים של Claude Code לבדם תופסים עשרות אלפי טוקנים. גם LM Studio ממליץ בבלוג שלו על לפחות 25 אלף טוקנים ל-Claude Code. מחבר Claude Code הנוכחי מעביר את הקשר הפרופיל, ולכן הסוכן יקבל 8192 ויתקע.
- **תיקון**: פרופיל סוכנים עם חישוב הקשר שמתחשב ב-KV מכומת ובמטמון. ראו 9.1.

#### F6. כל שגיאה חוזרת כ-HTTP 400 במבנה של OpenAI

- **מיקום**: [tools/sparkmoe/sparkmoe.cpp:2647](../tools/sparkmoe/sparkmoe.cpp#L2647)
- **מה קורה**: "המודל עדיין נטען", "השרת מופעל", "צריך להמתין לבקשות פעילות" ו"המודל לא נמצא" כולן חוזרות כ-400 עם `invalid_request_error`. לפי הסמנטיקה של OpenAI ו-Anthropic, 400 אומר "הבקשה שלך שגויה, אל תנסה שוב". לכן Claude Code ו-Codex לא ינסו שוב גם כשהבעיה זמנית. בנתיב `/v1/messages` המבנה אפילו לא תואם Anthropic (`{"type":"error","error":{...}}`).
- **אומת** (2026-12-07): מודל לא קיים מחזיר 400, שגיאות ב-`/v1/messages` חוזרות במבנה של OpenAI, וחריגה מההקשר חוזרת כ-`exceed_context_size_error` של llama-server בלי הקוד `context_length_exceeded`. חמש בדיקות יעד מסומנות E-02.
- **תיקון**: טקסונומיית שגיאות ומיפוי לכל פרוטוקול. ראו 7.1 ו-7.2.

#### F7. מחבר Claude Code יוצר התנגשות אימות ושובר מטמון

- **מיקום**: [tools/sparkmoe/connections.cpp:439](../tools/sparkmoe/connections.cpp#L439) ו-440, וגם 347 עד 351.
- **מה קורה**:
  1. מוגדרים גם `ANTHROPIC_AUTH_TOKEN` וגם `ANTHROPIC_API_KEY`. Claude Code מזהיר על התנגשות כשהשניים קיימים. Ollama מגדיר במפורש `ANTHROPIC_API_KEY=` ריק.
  2. חסר `CLAUDE_CODE_ATTRIBUTION_HEADER=0`. בלעדיו Claude Code מוסיף לפרומפט המערכת שורת ייחוס שמשתנה בין בקשות. הקידומת של הפרומפט משתנה, ומטמון ה-KV של llama.cpp לא נפגע ממנה פעם אחת. **עדכון 2026-12-07**: llama.cpp העדכני כבר מנרמל את השורה הזו (`normalize_anthropic_billing_header` ב-`tools/server/server-chat.cpp` מחליף את ערך `cch=` המשתנה), ולכן ייתכן שהבעיה כבר לא קיימת. צריך למדוד יציבות קידומת מול Claude Code אמיתי לפני A-10. המשתנה עדיין מומלץ כהגנה, כי הנרמול תלוי בפורמט של השורה.
  3. חסרים `CLAUDE_CODE_MAX_CONTEXT_TOKENS` ו-`CLAUDE_CODE_AUTO_COMPACT_WINDOW`. Claude Code מניח חלון ענק ולא ידחס בזמן.
  4. חסרים דגלי בידוד שמונעים מהגדרות Bedrock/Vertex או ממשתני סביבה קיימים לשנות את היעד, וכיבוי שרתי MCP של claude.ai.
- **ראיה**: [ollama/cmd/launch/claude.go](https://github.com/ollama/ollama/blob/main/cmd/launch/claude.go) מגדיר את כל אלה (פירוט בנספח ג').
- **תיקון**: ראו 9.9.

#### F8. שימוש ב-GPU כבוי בפועל

- **מיקום**: [tools/sparkmoe/sparkmoe.cpp:84](../tools/sparkmoe/sparkmoe.cpp#L84) (`gpu_layers = 0`) ונכתב כ-`n-gpu-layers = 0` בשורה 579.
- **מה קורה**: ב-llama.cpp העדכני `--fit` פעיל כברירת מחדל ומתאים את השכבות לזיכרון ההתקן, אבל רק לארגומנטים שלא הוגדרו. Spark Edge כותב `n-gpu-layers = 0` במפורש, ולכן גם במחשב עם RTX המודל רץ על ה-CPU בלבד. מנוע ההמלצות ([sparkmoe.cpp:818](../tools/sparkmoe/sparkmoe.cpp#L818) והלאה) לא בודק GPU ו-VRAM בכלל.
- **תיקון**: זיהוי חומרה ומתכנן שלוש-שכבות. ראו 8.6 ו-12.4.

#### F9. עצירת תהליכים בכוח וללא התאוששות

- **מיקום**: [tools/sparkmoe/sparkmoe.cpp:1225](../tools/sparkmoe/sparkmoe.cpp#L1225) - `TerminateJobObject(state.job, 0);`
- **מה קורה**: עצירה, הפעלה מחדש והחלפת מנוע הורגות את כל עצי התהליכים מיד. בקשות פעילות נקטעות בלי הודעה. אין watchdog שמזהה קריסה של ה-Router ומפעיל אותו מחדש, ואין dump לאבחון.
- **תיקון**: ראו 6.1 עד 6.3.

#### F10. מגבלת מקביליות של slot יחיד עם הזרמה מפורשת

- **מיקום**: [tools/sparkmoe/sparkmoe.cpp:520](../tools/sparkmoe/sparkmoe.cpp#L520)
- **מה קורה**: במצב `explicit` או `auto` חייב `parallel = 1`. Claude Code שולח בקשות רקע (כותרות, סיכומים, subagents) במקביל לבקשה הראשית. כולן נכנסות לתור. כל בקשת רקע שתופסת את ה-slot גם מוחקת את ה-KV של השיחה הראשית, ובלי מטמון פרומפטים (F3) השיחה הראשית תחשב הכל מחדש.
- **תיקון**: מודל עזר קטן, slot נוסף מוגבל, וניתוב לפי סשן. ראו 9.1 ו-9.4.

#### F11. ה-API המקומי פתוח לכל תהליך במחשב

- **מיקום**: [tools/sparkmoe/sparkmoe.cpp:2174](../tools/sparkmoe/sparkmoe.cpp#L2174) (`api_key = "sparkmoe-local"` קבוע) ו-`router_arguments` ב-[sparkmoe.cpp:1014](../tools/sparkmoe/sparkmoe.cpp#L1014) בלי `--api-key`.
- **מה קורה**: המפתח שמועבר לסוכנים לא נבדק בשום מקום. בדיקת ה-Host וה-Origin מגנה מפני דפי אינטרנט (DNS rebinding), וזה טוב. אבל אין אפשרות לחשוף את השרת ברשת המקומית עם מפתחות והרשאות, כמו ש-LM Studio ו-Jan מאפשרים.
- **תיקון**: ראו 13.1.

#### F12. מחבר סוכן ממתין רק 120 שניות לטעינה

- **מיקום**: `ensure_model_ready` ב-[sparkmoe.cpp:2185](../tools/sparkmoe/sparkmoe.cpp#L2185) (לולאה של 120 ניסיונות בשנייה).
- **מה קורה**: טעינת מודל של 18GB ומעלה מ-SSD במחשב חלש יכולה לקחת יותר משתי דקות, והפעלת הסוכן נכשלת.
- **תיקון**: התקדמות טעינה כ-SSE, וזמן המתנה לפי הערכה. ראו 9.6.

### 3.5 ממצאים חשובים נוספים (P1/P2)

| מזהה | ממצא | מיקום | פרק |
| --- | --- | --- | --- |
| F13 | שדה אחד `inference_threads` מוגדר גם ל-`threads` וגם ל-`threads-batch`. Prefill ו-decode צריכים מספר שונה | [sparkmoe.cpp:618](../tools/sparkmoe/sparkmoe.cpp#L618) | 8.2 |
| F14 | הנתיב החם במנוע: אירוע Windows חדש לכל chunk, סריקת כל המטמון לכל פינוי, `unordered_map` לכל resolve, `packaged_task` לכל קריאה. כל אלה זוהו בתוכנית ההאצה ועדיין קיימים | `moe-io-windows.cpp:78`, `moe-cache.cpp:21`, `moe-cache.cpp:365`, `moe-io-common.cpp:50` | 8.3 |
| F15 | MCP רק בצד הדפדפן (Streamable HTTP, SSE, WebSocket). הקוד של llama.cpp תומך ב-stdio דרך `--mcp-servers-config`, אבל המנהל לא מחווט אותו | `tools/ui/src/lib/services/mcp.service.ts`, `tools/server/server-mcp.cpp` | 10 |
| F16 | חיפוש מודלים: 20 תוצאות מ-HF לפי הורדות, בלי התאמה לחומרה, בלי המלצת כימות, בלי זיווג mmproj אוטומטי, בלי אימות SHA-256 | [downloads.cpp:264](../tools/sparkmoe/downloads.cpp#L264) | 12.2 |
| F17 | לוגים: טקסט גולמי של ה-Router, בלי רמות, בלי מזהה בקשה, בלי מדיניות שמירה ומחיקה | `append_log`, `begin_log_session_locked` | 7.3 |
| F18 | קובץ אבחון מכיל רק גרסה והגדרות Router | [sparkmoe.cpp:2568](../tools/sparkmoe/sparkmoe.cpp#L2568) | 7.7 |
| F19 | SmartiAI מזהה שרת לפי `/api/v1/models` (LM Studio) ואז `/props` (llama.cpp). דרך המנהל במצב Router, `/props` בלי `model` כנראה לא מחזיר `default_generation_settings`, ולכן SmartiAI נופל למצב "compatible" בלי התקדמות prefill. **יש לאמת** | `SmartiAI-Agent-for-Windows/smarti/agent/local_streaming.py:12` | 9.10 |
| F20 | אין `--sleep-idle-seconds`, `--slot-save-path`, `--cache-reuse` או `--models-memory-margin` בהפעלת ה-Router, למרות שכולם קיימים ב-upstream | [sparkmoe.cpp:1014](../tools/sparkmoe/sparkmoe.cpp#L1014) | 9.3, 6.4 |
| F21 | ברירת המחדל של KV היא f16. KV מכומת (q8_0) חוסך חצי זיכרון ומאפשר הקשר כפול לסוכנים | [sparkmoe.cpp:106](../tools/sparkmoe/sparkmoe.cpp#L106) | 9.1 |
| F22 | אין Content-Security-Policy לממשק המוטמע | [http-facade.cpp:11](../tools/sparkmoe/http-facade.cpp#L11) | 13.1 |
| F23 | רישיון PolyForm Noncommercial לרכיבי Spark Edge מגביל אימוץ ארגוני ותרומות | `LICENSING.md` | 17 |
| F24 | הערכת KV בהמלצה מחושבת לפי כל השכבות (`block_count`), גם במודלים היברידיים שבהם רק שכבות attention צורכות KV. התוצאה: הקשר מומלץ קטן מהנדרש | `model_recommendation` ב-[sparkmoe.cpp:870](../tools/sparkmoe/sparkmoe.cpp#L870) | 9.1 |

---

## 4. ניתוח מתחרים והשוואת מימושים

### 4.1 מפת השוק

| מוצר | מודל עסקי וקוד | חוזקה מרכזית | חולשה ביחס ל-Spark Edge |
| --- | --- | --- | --- |
| **LM Studio** | סגור (ה-SDK וה-CLI פתוחים) | ליטוש, גילוי מודלים, JIT עם TTL, guardrails, MCP, מפתחות הרשאה, daemon ללא ממשק (`llmster`), LM Link, אפליקציית סוכן נפרדת (Bionic), Split view, פרויקטים | אין הזרמה מה-SSD. מודל שלא נכנס ל-RAM פשוט לא רץ, או רץ דרך page file בצורה איטית מאוד |
| **Ollama** | פתוח (Go) | פשטות, רישום מודלים, `ollama launch` לכ-20 סוכנים, Anthropic API, `/v1/responses/compact`, מקביליות, מודלי ענן | אין שליטה עדינה ואין הזרמה. ממשק גרפי בסיסי |
| **Jan** | פתוח (Tauri + Rust) | מארח MCP מלא עם bun/uv מצורפים ו-OAuth, סוכן מובנה עם subagents, בדיקות יציבות קידומת, Trusted Hosts | אין הזרמה. מנוע llama.cpp רגיל |
| **KoboldCpp** | פתוח, קובץ EXE יחיד | אמולציה של הרבה APIs (KoboldAI, OpenAI, Ollama, A1111, ComfyUI), תמונה, קול, מוזיקה, סוכן עם מצבי אישור | ממשק מיושן, מכוון לתחביבנים |
| **llama-swap** | פתוח (Go), proxy | מחליף מודלים עם קבוצות, TTL, מטריצת מודלים שיכולים לרוץ יחד, עלויות פינוי, ניתוב לפי `session_id`, `sendLoadingState`, peers, שרת MCP | אין ממשק משתמש מלא ואין מנוע משלו |
| **Lemonade (AMD)** | פתוח | NPU של AMD, אמולציית Ollama API, MTP אוטומטי, יצירת תמונות | ממוקד בחומרת AMD |
| **Foundry Local (Microsoft)** | חלקית פתוח | Windows ML, NPU, ONNX | קטלוג מודלים מוגבל, לא GGUF |
| **Open WebUI / AnythingLLM** | פתוחים | RAG, סוכנים, צינורות, ממשק עשיר | אין מנוע. תלויים בשרת חיצוני |

### 4.2 מטריצת פערים מפורטת

מקרא: **יש**, **חלקי**, **אין**.

| יכולת | Spark Edge | LM Studio | Ollama | Jan | הערה |
| --- | --- | --- | --- | --- | --- |
| הזרמת מומחים מ-SSD ללא אובדן | **יש** | אין | אין | אין | היתרון המרכזי |
| מומחים ל-CPU ושאר המודל ל-GPU | אין (בממשק) | יש (`n_cpu_moe`, 0.4.0) | יש | חלקי | ב-upstream קיים `--n-cpu-moe` ו-`-ot` |
| התאמה אוטומטית לזיכרון ההתקן | אין (חסום ע"י `n-gpu-layers = 0`) | יש | יש | יש | upstream `--fit` |
| guardrails לפני טעינה | חלקי (הערכה בלבד) | יש | יש | חלקי | |
| JIT + TTL לפריקה אוטומטית | חלקי (autoload, בלי TTL) | יש | יש (`keep_alive`) | יש | upstream `--sleep-idle-seconds` |
| מקביליות (כמה בקשות יחד) | חלקי (`parallel=1` בהזרמה) | יש (4 slots, KV מאוחד) | יש | יש | |
| מטמון פרומפטים ב-RAM | **אין** (כבוי) | יש | יש | יש | F3 |
| KV פרסיסטנטי על דיסק | אין | חלקי (MLX checkpoints) | אין | אין | הזדמנות לבידול |
| OpenAI Chat/Completions | יש | יש | יש | יש | |
| OpenAI Responses | יש (upstream) | יש + stateful + MCP | יש + `compact` | חלקי | Codex צריך `compact` |
| Anthropic `/v1/messages` | יש (upstream), שגיאות לא תקניות | יש | יש | חלקי | F6 |
| אמולציית Ollama API | אין | אין | מקור | אין | KoboldCpp ו-Lemonade עושים זאת |
| REST ייעודי (טעינה, פריקה, מצב) | יש (`/api/*` של המנהל) | יש (`/api/v1`) | יש (`/api/*`) | יש | |
| מפתחות הרשאה והגשה ברשת | אין | יש | חלקי | יש (Trusted Hosts) | F11 |
| daemon ללא ממשק | חלקי (מצב רקע) | יש (`llmster`) | יש | חלקי | |
| CLI | חלקי (`llama-*`) | יש (`lms`) | יש | יש | |
| מחברי סוכנים | 4 (Codex, OpenCode, Continue, Claude ניסיוני) | Claude Code (תיעוד) | כ-20 עם `launch` | Claude Code | |
| מארח MCP stdio | **אין** בממשק | יש | אין (שרת), יש באפליקציה | יש + bun/uv + OAuth | F15 |
| MCP HTTP/SSE | יש (דפדפן) | יש | | יש | |
| אישורי כלים ודפוסי דילוג | חלקי | יש | | יש | |
| קיצוץ פלט כלים | אין | | | יש | |
| RAG / שיחה עם מסמכים | אין | יש | | יש | |
| גילוי מודלים עם התאמה לחומרה | חלקי | יש | יש (רישום) | יש | F16 |
| Split view / השוואת מודלים | אין | יש | | | |
| פרויקטים | אין | יש | | יש | |
| קול (STT/TTS) | אין בממשק (upstream תומך) | יש (Read Aloud) | יש | | upstream `/v1/audio/*`, `/v1/realtime` |
| יצירת תמונות | אין | | | | KoboldCpp, Lemonade |
| חבילות מנוע מתעדכנות | יש | יש | | יש | |
| עדכון אוטומטי לאפליקציה | אין | יש | יש | יש | |
| חתימת קוד | אין | יש | יש | יש | |
| עברית ו-RTL | **מצוין** | חלקי | | | |
| טלמטריה | אין (טוב) | | | אופציונלי | |

### 4.3 לקחים קונקרטיים מהקוד של המתחרים

#### Ollama: מרכז הפעלה לסוכנים

- **מה ראינו**: `cmd/launch/` מכיל מחבר לכל סוכן: `claude.go`, `claude_desktop.go`, `codex.go`, `codex_app.go`, `openclaw.go`, `opencode.go`, `cline.go`, `copilot.go`, `vscode.go`, `pi.go`, `kimi.go`, `qwen.go`, `droid.go`, `hermes.go` ועוד.
- **מחבר Claude Code** (`claude.go`, שורות 66 עד 96 ו-188 עד 222) מגדיר בתוך התהליך בלבד:
  - `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN=ollama`, ו-`ANTHROPIC_API_KEY=` ריק.
  - `CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST=1` ואיפוס של כל `CLAUDE_CODE_USE_BEDROCK/VERTEX/FOUNDRY/...`.
  - `CLAUDE_CODE_ATTRIBUTION_HEADER=0` (מונע שבירת מטמון KV).
  - `ENABLE_CLAUDEAI_MCP_SERVERS=false`, `CLAUDE_CODE_TOTAL_TOKENS_REMINDER=off`, כיבוי דיווח שגיאות ומשוב.
  - `CLAUDE_CODE_AUTO_MODE_SERVER=0` (אין בדיקות auto-mode בצד שרת).
  - מודלים לכל הדרגות (`ANTHROPIC_DEFAULT_OPUS/SONNET/HAIKU_MODEL`, `CLAUDE_CODE_SUBAGENT_MODEL`).
  - `CLAUDE_CODE_MAX_CONTEXT_TOKENS`, `CLAUDE_CODE_AUTO_COMPACT_WINDOW` (בין 100K ל-1M), `CLAUDE_CODE_MAX_OUTPUT_TOKENS`.
  - בדיקת התקנה והצעה להתקין.
- **`context_window.go`**: חלון ההקשר שמועבר לסוכן הוא **מה שהמודל באמת נטען איתו** (מ-`/api/ps`), לא המקסימום התיאורטי.
- **`openclaw.go`**: כותב ספק ל-`~/.openclaw/openclaw.json` עם `contextWindow`, `maxTokens`, `reasoning` לפי יכולת חשיבה, ו-`input` עם `image` רק אם יש ראייה.
- **`server/responses_compact.go`**: middleware שמטפל בבקשות דחיסה של Codex ב-`/v1/responses/compact`.
- **`server/inference_request_log.go`**: לוג בקשות מלא לאבחון, רק כשמשתנה `OLLAMA_DEBUG_LOG_REQUESTS` מופעל.

#### Jan: MCP ברמה מקצועית

- **`core/mcp/helpers.rs`** (שורות 500 עד 600): אם הפקודה היא `npx`, Jan מריץ אותה דרך `bun x` המצורף. אם היא `uvx`, דרך `uv tool run` המצורף, עם תיקיית cache ייעודית. אם זה נכשל, נפילה ל-`npx`/`uvx` של המערכת, עם לוג של stderr. כך MCP עובד גם בלי Node או Python מותקנים.
- **`core/mcp/oauth.rs`**: OAuth לשרתי MCP מרוחקים.
- **`core/mcp/truncate.rs`**: כל פלט כלי עובר קיצוץ לפי מספר תווים מוגדר, עם הודעה מפורשת למודל שהפלט קוצץ.
- **`core/mcp/lockfile.rs`** וניקוי תהליכים יתומים (`kill_orphaned_mcp_process_with_app`).
- **`core/agent/prefix_stability.rs`**: חבילת בדיקות שמשווה **בייטים סדורים** של שתי בקשות עוקבות ומוודאת שהקידומת זהה. בדיקה נכשלת מדווחת את ההיסט שבו הבקשות נפרדו. זו הדרך הנכונה להבטיח פגיעות במטמון.
- **`core/server/proxy.rs`** (שורות 577 עד 605): בקשות בלי Origin (SDK, curl, Claude Code) מותרות. בקשות דפדפן רק ממקור מהימן או מרשימת Trusted Hosts.
- סוכן מובנה עם `compaction.rs`, `subagent.rs`, `skills.rs`, `hooks_config.rs`, `todo.rs`, `memory.rs` ו-`otel`.

#### llama-swap: תזמון חכם של מודלים

- מפתחות תצורה בולטים: `ttl`, `groups` (`swap`, `exclusive`, `persistent`), `matrix` (אילו מודלים יכולים להיטען יחד), `evict_cost`, `pins`, `preload`, `priority`, `concurrencyLimit`, `session_id`, `sendLoadingState`, `peers`, `captureBuffer`, `logRequests`, `stripParams`/`setParams`, `aliases`.
- **`sendLoadingState`**: בזמן טעינת מודל, הלקוח מקבל אירועי סטטוס בתוך הזרם, כך שהוא רואה "טוען מודל..." במקום שקט.
- **ניתוב לפי `session_id`**: בקשות של אותה שיחה הולכות לאותו מופע, כדי לנצל את ה-KV.
- **`mcpserver`**: llama-swap חושף את עצמו כשרת MCP.

#### LM Studio: ליטוש ומוצר

- **הגדרות שנצפו בהתקנה המקומית**: `developer.jitModelTTL` (TTL של שעה), `modelLoadingGuardrails` עם "load anyway", `chat.skipToolConfirmationPatterns`, `developer.separateReasoningContentInAPI`, `developer.apiPredictionHistoryEviction` (היסטוריית בקשות API ל-30 יום), `chat.visualizeSpeculativeDecoding`, `userInterfaceComplexityLevel`, `chat.moveDeletedItemsToTrash`, `defaultContextLength`.
- **הגדרות שרת**: `networkInterface: 0.0.0.0` (הגשה ברשת), `justInTimeModelLoading`, `logSensitiveData` (מתג מפורש), `fileLoggingMode`.
- **מבנה נתונים**: `extensions/backends` עם גרסאות מנוע מרובות (AVX2, Vulkan), `extensions/plugins/mcp`, `hub/skills`, `projects`, `scratchpads`, `working-directories`, `retrieval-database.db` (RAG), `prompt-cache`, `draft-model-compatibility-cache.json`, `gguf-metadata-cache.json`.
- **מהיומן**: `/v1/messages` (0.4.1), מפתחות הרשאה ו-`/api/v1` עם טעינה ופריקה (0.4.0), חיבורי MCP נטענים לפי דרישה (0.4.0), split view (0.4.0), דחיסת הקשר, מטמון GPU ניסיוני למומחים (Bionic 1.1.10).

#### KoboldCpp ו-Lemonade: אמולציה

שניהם מראים שאמולציה של API של מתחרה היא דרך זולה לקבל אקוסיסטם שלם. Lemonade מממש `/api/chat`, `/api/generate`, `/api/show` של Ollama. KoboldCpp מממש OpenAI, Ollama, A1111 ו-ComfyUI.

#### SmartiAI: מה האפליקציה שלך מצפה לקבל

- ברירת המחדל היא LM Studio ב-`http://localhost:1234/v1` (`smarti/config.py:2002`).
- זיהוי סוג השרת (`smarti/agent/local_streaming.py:12`): קודם `/api/v1/models` (LM Studio), אחר כך `/props` (llama.cpp).
- ב-llama.cpp SmartiAI משתמש ב-`/apply-template` ואז `/completion` עם `return_progress: true` ו-`cache_prompt: true` כדי להציג התקדמות prefill.
- ב-LM Studio הוא משתמש ב-`/api/v1/chat` עם אירועי `prompt_processing.progress`, `reasoning.delta`, `message.delta`, `chat.end`.
- תקציב חשיבה ב-LM Studio עובר דרך SDK פרטי של Node (`lmstudio_prediction.py`).
- **מסקנה**: כדי ש-SmartiAI יקבל ב-Spark Edge את כל היכולות (התקדמות prefill, תקציב חשיבה, מטמון), צריך מסלול זיהוי ייעודי ב-Spark Edge, או אמולציה של `/api/v1` של LM Studio, או שניהם (ראו 9.10).

#### OpenClaw: מה הוא צריך

- לפי `docs/gateway/local-models.md`: הקשר גדול, Responses API (`api: "openai-responses"`) כדי להפריד חשיבה מהטקסט הסופי, מודל טעון כל הזמן (טעינה קרה היא סיבה נפוצה ל"תקיעה"), ו-`models.mode: "merge"` כדי לשמור ספקי ענן כגיבוי.
- נדרש מחבר שכותב את הספק ל-`~/.openclaw/openclaw.json` בבטחה, עם גיבוי (ראו 9.9).

---

## 5. חזון, עקרונות ומדדי צפון

### 5.1 חזון

> **Spark Edge מריץ כל מודל פתוח על כל מחשב Windows, מלפטופ של 8GB ועד תחנת עבודה, ומחבר אותו לכל סוכן, באמינות של שירות ענן ובשקיפות מלאה.**

### 5.2 עקרונות מוצר

1. **ללא אובדן כברירת מחדל**. כל האצה שמשנה חישוב היא אופציה מפורשת עם תווית.
2. **עובד מהקופסה**. משתמש שלא יודע מה זה ubatch מקבל תוצאה טובה. מתקדמים מקבלים את כל הכפתורים.
3. **סוכנים הם אזרחים מדרגה ראשונה**. כל החלטת ברירת מחדל נבחנת גם מול Claude Code, Codex, OpenClaw ו-SmartiAI, לא רק מול צ'אט.
4. **לעולם לא שקט**. כל המתנה מוסברת: טעינה, prefill, קריאה מה-SSD, תור.
5. **מתאושש לבד**. קריסה היא אירוע שמטופל, לא סוף הסשן.
6. **פרטיות קודמת לנוחות**. שום דבר לא יוצא מהמחשב בלי פעולה מפורשת.
7. **upstream הוא נכס**. משתמשים במה שקיים ב-llama.cpp, משנים מעט ככל האפשר בקבצי upstream, ומתעדכנים לעיתים קרובות.
8. **עברית ראשונה, עולמי תמיד**.

### 5.3 מדדי צפון

| מדד | הגדרה | יעד 1.0 |
| --- | --- | --- |
| זמן עד צ'אט ראשון | מהתקנה ועד תשובה ראשונה, כולל הורדת מודל מומלץ | פחות מ-5 דקות בחיבור 100Mbps |
| הצלחת סבב סוכן | אחוז הסבבים של חבילת בדיקות סוכן (כלים, עריכה, רב-סבב) שמסתיימים בהצלחה | 95% עם מודל מומלץ |
| TTFT חוזר לסוכן | זמן לטוקן ראשון בבקשה שנייה עם אותו פרומפט מערכת | פחות מ-2 שניות + זמן ה-suffix |
| סשנים ללא קריסה | אחוז סשנים בלי קריסת מנהל, Router או מודל שהמשתמש ראה | מעל 99.5% |
| ניצול SSD בהזרמה | קצב קריאה אפקטיבי מול קצב רציף מקסימלי של הכונן | מעל 60% בטעינות קרות |
| גודל מודל מקסימלי לכל GB RAM | פרמטרים שרצים ביציבות ב-2 טוקנים לשנייה ומעלה | 6B ומעלה לכל GB (MoE). יעד שאפתני שדורש מדידה |

---

## 6. ציר 1: יציבות ואמינות

**מטרה**: Spark Edge לא נתקע, לא מאבד בקשות בשקט, ומתאושש לבד מכל תקלה צפויה.

### 6.1 מפקח תהליכים (Supervisor) - P0, מאמץ L

**מצב קיים**: `start_router_locked` ו-`stop_router_locked` מנהלים תהליך Router אחד. אין לולאת ניטור. קריסה מזוהה רק כשבקשה הבאה נכשלת או כשהממשק מבקש סטטוס.

**תכנון**:

```mermaid
stateDiagram-v2
    [*] --> Stopped
    Stopped --> Starting: start()
    Starting --> Ready: /health 200
    Starting --> Failed: timeout / exit
    Ready --> Draining: stop() / restart() / engine switch
    Draining --> Stopped: active=0 או timeout
    Ready --> Crashed: process exit לא צפוי
    Crashed --> Backoff: crash_count < N
    Backoff --> Starting: אחרי השהיה (1s, 2s, 4s ... עד 60s)
    Crashed --> SafeMode: crash_count >= N בחלון של 10 דקות
    SafeMode --> Starting: המשתמש אישר / שינה פרופיל
```

**שלבי מימוש**:

1. ליצור מודול חדש `tools/sparkmoe/supervisor.{h,cpp}` שמכיל את מכונת המצבים ואת ה-handle של התהליך. להעביר אליו את `start_router_locked`, `stop_router_locked`, `router_ready_locked` ו-`process_running_locked`.
2. ב-Windows: thread שממתין על `WaitForMultipleObjects` עם handle התהליך ואירוע עצירה. יציאה לא צפויה מעבירה ל-`Crashed`. ב-POSIX: `waitpid` ב-thread ייעודי.
3. **ניטור בריאות פעיל**: כל 5 שניות `GET /health` עם timeout של שנייה אחת. שלושה כשלונות רצופים כשהתהליך חי, ובלי בקשה פעילה ארוכה, מסמנים `Hung`. לא להרוג תהליך באמצע prefill ארוך: לבדוק את `/slots` לפני שמחליטים שהוא תקוע.
4. **שחזור מצב**: לשמור את רשימת המודלים שהיו טעונים (`state.loaded_models` קיים) ולטעון אותם מחדש אחרי הפעלה, בסדר עדיפות: המודל האחרון שהיה בשימוש קודם.
5. **Safe mode**: אחרי N קריסות (ברירת מחדל 3) בעשר דקות, לא להפעיל שוב אוטומטית. להציג בממשק כרטיס: "המודל X קרס 3 פעמים בטעינה עם הפרופיל Y" עם כפתורים: חזרה לפרופיל האחרון שעבד, הפעלה במצב בטוח (בלי הזרמה, הקשר 4096, בלי MTP), פתיחת לוג.
6. **פרופיל אחרון שעבד**: כל טעינה מוצלחת שהחזיקה מעמד 60 שניות ובקשה אחת לפחות נשמרת כ-`last_known_good` לכל מודל.
7. ב-API הניהול: `GET /api/status` יחזיר `phase`, `crash_count`, `last_crash_at`, `last_exit_code`, `safe_mode`.

**תנאי קבלה**:

- הריגה ידנית של `llama-server.exe` ממנהל המשימות מחזירה את השירות לבד תוך 10 שניות, עם המודל שהיה טעון.
- שלוש קריסות מכוונות (למשל פרופיל עם MTP לא תואם) מעבירות ל-Safe mode ולא נכנסות ללולאה אינסופית.
- בקשה זורמת שנקטעה בגלל קריסה מקבלת אירוע `error` מסודר ב-SSE עם קוד `SE-ENGINE-CRASHED` ולא סתם ניתוק.

### 6.2 שכבת Proxy ללא נעילה גלובלית - P0, מאמץ M

**מצב קיים**: ראו F1. `operation_mutex` מגן על שלושה דברים שונים: שינוי הגדרות, טעינת מודל, ומעבר בקשה. זה יוצר צוואר בקבוק.

**תכנון**:

1. **להפריד את הנעילות לפי משאב**:
   - נעילת "מחזור חיים של מודל" לכל מזהה מודל (`std::map<std::string, std::shared_mutex>`). טעינה ופריקה לוקחות נעילה בלעדית. בקשת היסק לוקחת נעילה משותפת רק לבדיקת המצב ואז משחררת.
   - נעילת "תצורה גלובלית" נפרדת לשינוי preset והפעלת Router מחדש.
   - **שום נעילה לא מוחזקת במהלך העברת התשובה**.
2. **ספירת בקשות פעילות לכל מודל**, לא רק גלובלית. פריקה של מודל A לא תמתין לבקשות של מודל B.
3. **טעינה משותפת**: אם שלוש בקשות מגיעות בזמן שמודל נטען, כולן ממתינות לאותו `std::shared_future` של הטעינה, במקום שכל אחת תנסה לטעון.
4. **תור עם עדיפויות במנהל** (אופציונלי בשלב ראשון): בקשות אינטראקטיביות (מהממשק, מהסוכן הראשי) לפני בקשות רקע (כותרות, סיכומים). זיהוי רקע: כותרת `X-Spark-Priority: background`, או היוריסטיקה לפי `max_tokens` קטן ומודל ה-Haiku של Claude Code.
5. **ביטול**: כשהלקוח מתנתק, `proxy_request` כבר עוצר את הלקוח הפנימי. לוודא שגם הבקשה ב-Router מבוטלת (llama-server מבטל כשהחיבור נסגר) ולהוסיף בדיקה.

**קבצים**: `tools/sparkmoe/sparkmoe.cpp` (lambda של `proxy`, `prepare_model`), `tools/sparkmoe/http-facade.cpp`. מומלץ להוציא את ה-proxy למודול `inference-gateway.{h,cpp}`.

**תנאי קבלה**:

- בדיקה אוטומטית: בקשה לא-זורמת ארוכה (n_predict גדול) ובמקביל בקשה זורמת לאותו מודל. הבקשה הזורמת מתחילה לקבל טוקנים בלי להמתין לסיום הראשונה (אם יש slot פנוי), או נכנסת לתור של ה-Router ולא לנעילה של המנהל.
- טעינת מודל B לא חוסמת יצירה במודל A שכבר טעון (כש-`models-max >= 2`).

### 6.3 כיבוי מסודר וניקוז בקשות - P0, מאמץ S

1. `stop()` עובר למצב `Draining`: המנהל מחזיר 503 עם `Retry-After` לבקשות חדשות, ממתין לסיום בקשות פעילות עד timeout (ברירת מחדל 30 שניות, אפשרות "עצור עכשיו" בממשק).
2. לשלוח ל-Router בקשת כיבוי רכה. אם אין ב-llama-server נקודת קצה כזו, אפשר להוסיף `POST /shutdown` מוגן במפתח (שינוי קטן בקובץ upstream שיתועד במלאי ה-patch-ים), או להשתמש ב-`GenerateConsoleCtrlEvent` כשהתהליך נוצר בקבוצת קונסול נפרדת. רק אחרי timeout להשתמש ב-`TerminateJobObject`.
3. הממשק מציג "ממתין לסיום 2 בקשות פעילות..." עם כפתור לעצירה מיידית.

### 6.4 שומר זיכרון ולחץ זיכרון - P0, מאמץ M

**רקע**: במחשב של 16GB, עם מודל מוזרם ועם הדפדפן והסוכן, הזיכרון הפנוי ירד ל-1.4GiB (לפי `LATENCY_INVESTIGATION.md`). כשזה קורה Windows מתחיל להעביר דפים לקובץ הדפדוף, וכל המחשב קופא.

**תכנון**:

1. **ניטור**: `CreateMemoryResourceNotification(LowMemoryResourceNotification)` והתראה תקופתית של `GlobalMemoryStatusEx` ו-`GetPerformanceInfo` (commit charge מול commit limit).
2. **תגובה מדורגת**:
   - רמה 1 (פחות מ-15% פנוי): התראה בממשק, הפסקת prefetch זמני.
   - רמה 2 (פחות מ-8%): הקטנת מטמון המומחים ההיברידי דרך `POST /sparkmoe/v1/paging/cache` הקיים, בצעדים של 256MiB, עד הרצפה הבטוחה. הקטנת מטמון הפרומפטים.
   - רמה 3 (פחות מ-4% או commit קרוב לגבול): פריקת מודלים לא פעילים לפי LRU, ואז השהיית בקשות חדשות עם 503.
3. **בדיקה לפני טעינה (guardrail)**: לחשב את הזיכרון הנדרש (משקלים קבועים, KV לפי הקשר וסוג, מטמון מומחים, מטמון פרומפטים, buffers של חישוב, תקורה של 10%) מול הזיכרון הפנוי. אם לא נכנס: להציג אזהרה עם הצעות (הקטנת הקשר, KV q8_0, הזרמה) וכפתור "טען בכל זאת", כמו ב-LM Studio.
4. **בדיקת page file**: אם קובץ הדפדוף קטן מדי או מושבת, להמליץ, כי commit של מטמון היברידי עלול להיכשל.
5. להעביר את `--models-memory-margin` ל-Router (קיים ב-upstream) כדי שיפרוק מודלים לפי זיכרון.

**תנאי קבלה**: בדיקת לחץ שממלאת זיכרון בתהליך אחר גורמת להקטנת המטמון, בלי קריסה ובלי שינוי בפלט (logits זהים, כי המטמון משפיע רק על מיקום ולא על משקלים).

### 6.5 עמידות לאירועי Windows - P1, מאמץ M

| אירוע | מה לעשות | API |
| --- | --- | --- |
| שינה וחזרה | לבדוק את ה-Router ואת handles של הקבצים. לבטל בקשות שנקטעו עם שגיאה ברורה | `WM_POWERBROADCAST` עם `PBT_APMRESUMEAUTOMATIC` |
| מעבר לסוללה | אופציה: להקטין threads, לעצור הורדות, לכבות prefetch | `RegisterPowerSettingNotification`, `GUID_ACDC_POWER_SOURCE` |
| כונן מודלים נותק (USB, רשת) | לסמן מודלים כחסרים, לא לקרוס. `model_files_present` כבר קיים, צריך לחווט אותו לאירוע | `RegisterDeviceNotification` / בדיקה תקופתית |
| התנתקות משתמש וכיבוי | כיבוי מסודר מהיר | `WM_QUERYENDSESSION`, `WM_ENDSESSION` |
| Explorer הופעל מחדש | הוספת אייקון המגש מחדש (כבר מטופל עם `TaskbarCreated`) | קיים |
| פורט 18080 תפוס | לבחור פורט חלופי ולכתוב קובץ גילוי (ראו 9.11) | |
| עדכון Windows דורש הפעלה מחדש | התראה אם יש בקשה פעילה | `RegisterApplicationRestart` לשחזור אחרי עדכון |

### 6.6 אמינות תצורה - P1, מאמץ S

1. ולידציה מלאה של `config.json` מול סכמה (JSON Schema שנשמר במאגר ומשמש גם בדיקות).
2. גיבוי מתגלגל: לשמור את 5 הגרסאות האחרונות של `config.json` עם חותמת זמן, ופעולת "שחזר הגדרות מ..." בממשק.
3. בדיקות הגירה: קבצי config מכל גרסה שפורסמה (0.2, 0.3, 0.4, 0.5) נשמרים כ-fixtures ונטענים בכל build.

### 6.7 בדיקות כאוס ו-soak - P1, מאמץ L

רשימת תרחישים שירוצו אוטומטית לפני כל גרסה:

1. הריגת תהליך המודל באמצע זרם.
2. הריגת ה-Router באמצע טעינה.
3. קובץ GGUF שנקטע (הורדה חלקית) ושבור ב-metadata.
4. כונן מלא בזמן כתיבת לוג או הורדה.
5. שגיאות קריאה מוזרקות (מצב בדיקה ב-`moe-io` שכבר קיים ל-"forced failure").
6. 200 בקשות מקביליות לממשק הניהול בזמן טעינה.
7. שינה וחזרה של המחשב (ידני ברשימת בדיקות הגרסה).
8. **Soak של 12 שעות**: הקלטה של תעבורת סוכן אמיתית (ראו 7.4) שמנוגנת מחדש בלולאה. מדידה: דליפת זיכרון (private bytes), ידיות פתוחות, קבצי לוג, זמני תגובה.

---

## 7. ציר 2: ניהול שגיאות, לוגים ותצפיתיות

**מטרה**: כל תקלה מקבלת שם, הסבר בעברית ובאנגלית, ופעולה מומלצת. כל בקשה ניתנת למעקב מקצה לקצה.

### 7.1 טקסונומיית שגיאות - P0, מאמץ M

**מבנה קוד שגיאה**: `SE-<תחום>-<מקרה>`. כל קוד מוגדר פעם אחת בקובץ נתונים (`tools/sparkmoe/errors.json`) שמשמש גם את המנהל, גם את הממשק וגם את התיעוד.

```json
{
  "SE-LOAD-INSUFFICIENT-MEMORY": {
    "http": 507,
    "openai_type": "server_error",
    "anthropic_type": "api_error",
    "retryable": false,
    "he": "אין מספיק זיכרון לטעינת המודל עם ההגדרות הנוכחיות.",
    "en": "Not enough memory to load the model with the current settings.",
    "actions": ["reduce_context", "enable_kv_q8", "enable_ssd_streaming", "load_anyway"],
    "doc": "docs/errors/SE-LOAD-INSUFFICIENT-MEMORY.md"
  }
}
```

רשימה ראשונית מלאה נמצאת בנספח ה'. תחומים:

| תחום | דוגמאות |
| --- | --- |
| `LOAD` | זיכרון לא מספיק, קובץ חסר, GGUF פגום, ארכיטקטורה לא נתמכת, mmproj לא תואם, טעינה ארכה מדי |
| `PAGING` | פריסת מומחים לא תואמת, מטמון קטן מדי, קריאה קצרה, timeout בקריאה, I/O ישיר לא נתמך |
| `CTX` | הקשר חרג, microbatch קטן מ-MTP, checkpoint נכשל |
| `ENGINE` | Router לא עלה, קרס, תקוע, מנוע לא תואם ל-CPU (AVX2 חסר) |
| `REQ` | מודל לא נמצא, פרמטר לא תקין, תבנית צ'אט נכשלה, כלי לא תקין |
| `BUSY` | תור מלא, מודל בטעינה, ניקוז לפני כיבוי |
| `AUTH` | מפתח חסר, מפתח שגוי, מקור לא מורשה |
| `MCP` | שרת לא עלה, timeout בכלי, OAuth נכשל, כלי נדחה ע"י המשתמש |
| `DL` | הורדה נכשלה, SHA-256 לא תואם, אין מקום בכונן, דורש אישור רישיון ב-HF |

**מימוש**:

1. מחלקת חריגה `spark_error` ב-C++ עם `code`, `params` (למשל הזיכרון הנדרש מול הקיים), ו-`cause`.
2. מחולל שגיאות בשרת: המנהל מתרגם הודעות שגיאה של llama-server לקודים, לפי טבלת התאמה (regex על ההודעה, עדיף קוד שגיאה מובנה ב-upstream כשקיים).
3. הממשק מציג כרטיס שגיאה עם הסבר, כפתורי פעולה ("הקטן הקשר ל-16K וטען שוב"), וקישור לתיעוד.

### 7.2 סמנטיקת HTTP ומעטפות לכל פרוטוקול - P0, מאמץ M

| מצב | HTTP | כותרות | OpenAI | Anthropic | Ollama |
| --- | --- | --- | --- | --- | --- |
| פרמטר לא תקין | 400 | | `invalid_request_error` | `invalid_request_error` | `{"error":"..."}` |
| מפתח חסר או שגוי | 401 | | `authentication_error` | `authentication_error` | |
| מקור לא מורשה | 403 | | `permission_error` | `permission_error` | |
| מודל לא קיים | 404 | | `model_not_found` (code) | `not_found_error` | |
| הקשר חרג | 400 | | code `context_length_exceeded` | `invalid_request_error` עם הודעה על אורך | |
| בקשה גדולה מדי | 413 | | | `request_too_large` | |
| תור מלא | 429 | `Retry-After` | `rate_limit_error` | `rate_limit_error` | |
| מודל בטעינה, שרת עולה | 503 | `Retry-After` לפי הערכת זמן טעינה | `server_error` + code `model_loading` | `overloaded_error` (529) | |
| קריסה במהלך בקשה | 500 / אירוע SSE | | `server_error` | `api_error` | |

**חשוב**: ל-Claude Code יש מנגנון ניסיון חוזר מובנה ל-429, 5xx ו-529. החזרת הקוד הנכון מספיקה כדי שהסוכן ימתין ויחזור, במקום להיכשל.

**בזרם SSE**: שגיאה אחרי שהכותרות נשלחו חייבת לצאת כאירוע במבנה הפרוטוקול:

- OpenAI: `data: {"error":{"message":"...","type":"server_error","code":"SE-ENGINE-CRASHED"}}`
- Anthropic: `event: error` ואחריו `data: {"type":"error","error":{"type":"api_error","message":"..."}}`

**קבצים**: מודול חדש `tools/sparkmoe/api-errors.{h,cpp}` שמקבל `spark_error` ומשטח אותו לפי נתיב הבקשה.

### 7.3 לוגים מובנים - P0, מאמץ M

**מצב קיים**: קובץ טקסט אחד לכל סשן שמכיל את פלט ה-Router כמו שהוא. אין רמות ואין מזהה בקשה.

**תכנון**:

1. **שני ערוצים**:
   - `spark-edge-YYYYMMDD.jsonl`: אירועים מובנים של המנהל (JSON Lines).
   - `engine-<session>.log`: פלט גולמי של ה-Router (כמו היום), עם קישור לסשן.
2. **סכמת אירוע**:

```json
{"ts":"2026-11-23T10:15:02.331Z","lvl":"info","cmp":"gateway","evt":"request.completed",
 "rid":"req_7f3a","model":"qwen3.6-35b-a3b","api":"anthropic.messages","stream":true,
 "status":200,"ms_total":48211,"ms_queue":12,"ms_load":0,"prompt_tokens":21544,
 "cached_tokens":21102,"gen_tokens":412,"client":"claude-code/2.1.x"}
```

3. **רמות**: `error`, `warn`, `info`, `debug`, `trace`. שינוי רמה בזמן ריצה מהממשק בלי הפעלה מחדש.
4. **רוטציה ושמירה**: עד 20MB לקובץ, עד 200MB בסך הכל, מחיקת קבצים מעל 14 יום. ניתן להגדרה.
5. **פרטיות**: תוכן פרומפטים ותשובות **לא נרשם** כברירת מחדל. מתג "רשום תוכן לאבחון" (כמו `logSensitiveData` ב-LM Studio) עם אזהרה ברורה ותוקף אוטומטי של 24 שעות.
6. **צפייה בממשק**: מסך Activity עם סינון לפי רמה, רכיב, מודל ומזהה בקשה, חיפוש, הדגשת שגיאות, וזרם חי (SSE מהמנהל).
7. **כתיבה לא חוסמת**: תור בזיכרון ו-thread כותב. `append_log` הנוכחי כותב תחת mutex בקובץ, וזה עלול להאט נתיב חם.

### 7.4 מעקב בקשות מקצה לקצה - P0, מאמץ L

זה הכלי שיענה סוף סוף על השאלה "למה חיכיתי דקה".

1. **מזהה בקשה**: המנהל יוצר `X-Request-Id` (או מקבל מהלקוח), מעביר ל-Router ולתהליך המודל, ומחזיר בכותרת התשובה.
2. **ציר זמן לכל בקשה** (מאחד את פריטים M1 ו-M2 מתוכנית ההאצה):

| שלב | מקור המדידה |
| --- | --- |
| `queue` | המנהל: מקבלה ועד העברה ל-Router |
| `model_load` | המנהל: המתנה לטעינה |
| `template` | השרת: עיבוד תבנית ו-tokenize |
| `cache_lookup` | השרת: `n_tokens_cached`, slot שנבחר, האם שוחזר ממטמון RAM או דיסק |
| `prefill` | השרת: זמן וקצב, מספר טוקנים |
| `mtp_catchup` | השרת: עיבוד ההקשר בראש ה-MTP |
| `first_token` | השרת |
| `decode` | השרת: קצב, אחוז קבלה של MTP |
| `paging` | הפרש מונים של ההזרמה בבקשה זו בלבד: hits, misses, MB שנקראו, זמן המתנה |
| `stream_end` | המנהל |

3. **מימוש בשרת**: הנתונים קיימים חלקית ב-`timings` של llama-server. צריך להוסיף את הפרש מוני ההזרמה לכל בקשה (snapshot בתחילת הבקשה ובסופה, במיוחד כש-`parallel=1` זה מדויק). עדיף לחשוף כשדה הרחבה `spark_timings` בתשובה הסופית ובאירוע האחרון בזרם.
4. **היסטוריית בקשות**: `GET /api/requests?limit=100` עם הסיכום (בלי תוכן). שמירה ל-30 יום כמו ב-LM Studio.
5. **מסך Requests בממשק**: רשימה, ציר זמן גרפי לכל בקשה (Gantt קטן), "למה זה היה איטי" (כלל פשוט: אם `prefill` מעל 70% ו-`cached_tokens` קטן, להסביר שהמטמון לא נפגע ולמה), ייצוא כ-cURL.
6. **הקלטה וניגון** (מצב מפתחים): הקלטת בקשות מלאות לקובץ מקומי, לשימוש בבדיקות soak ובשחזור באגים.

### 7.5 ניתוח פגיעות במטמון (Prefix Diff) - P1, מאמץ M

בהשראת `prefix_stability.rs` של Jan:

1. השרת שומר hash מצטבר של כל 256 טוקנים בקידומת של כל slot.
2. כשבקשה חדשה מגיעה ופוגעת רק בחלק מהקידומת, השרת מדווח את מיקום הטוקן שבו הבקשות נפרדו ואת 40 התווים סביבו (רק אם רישום תוכן מופעל).
3. הממשק מציג: "פגיעה במטמון: 2,104 מתוך 21,544 טוקנים. הבקשות נפרדו בטוקן 2,104: נראה שיש חותמת זמן בפרומפט המערכת". זה מאתר מיד בעיות כמו כותרת הייחוס של Claude Code.

### 7.6 מדדים ולוח בקרה חי - P1, מאמץ M

1. `--metrics` כבר מופעל ב-Router. להוסיף מדדי מנהל בפורמט Prometheus ב-`/metrics` של המנהל: בקשות לפי סטטוס, זמן תור, טעינות, קריסות, MCP.
2. **לוח בקרה בממשק** ("Mission Control"): גרף זמן אמת של RAM ו-VRAM, קצב קריאה מה-SSD, אחוז פגיעה במטמון המומחים, טוקנים לשנייה **רגעיים** (לא ממוצע מצטבר), slots פעילים ותור.
3. ייצוא OpenTelemetry (OTLP) אופציונלי וכבוי כברירת מחדל, למשתמשים מתקדמים.

### 7.7 חבילת תמיכה וכלי Doctor - P1, מאמץ M

**חבילת תמיכה** (`POST /api/support-bundle` שיוצר ZIP):

- פרטי מערכת: גרסת Windows, CPU ודגלי ISA, ליבות P ו-E, RAM, GPU ודרייברים, סוג כונן לכל תיקיית מודלים, מקום פנוי, page file, תוכנית חשמל.
- תצורה אחרי השחרה (בלי נתיבים אישיים, שמות משתמש או מפתחות).
- הלוגים האחרונים, dumps מקומיים, manifest של המנוע, תוצאת benchmark אחרונה.
- **מסך סקירה לפני שמירה**: המשתמש רואה בדיוק מה נכלל. אין העלאה אוטומטית לשום מקום.

**Doctor** (גם כ-CLI `spark doctor` וגם במסך):

| בדיקה | איך |
| --- | --- |
| WebView2 Runtime | קיים (לוגיקה ב-`desktop-window.cpp`) |
| VC++ Runtime ו-DLLs | טעינה ניסיונית |
| AVX2 / AVX-512 / AMX | `__cpuid` |
| גרסת דרייבר GPU מול המינימום למנוע | DXGI + רישום |
| תיקיית מודלים על HDD | `IOCTL_STORAGE_QUERY_PROPERTY` עם `StorageDeviceSeekPenaltyProperty` |
| **סריקת Windows Defender על קבצי GGUF** | בדיקת השהיה בקריאה ראשונה. אם סריקה בזמן אמת מאטה קריאות, להציע (באישור המשתמש בלבד) להחריג את תיקיית המודלים. לא לשנות הגדרות אבטחה לבד |
| תמיכה בנתיבים ארוכים | רישום `LongPathsEnabled` |
| page file | גודל ומיקום |
| תוכנית חשמל | Balanced / Best performance |
| חום וויסות | ירידת תדר מתמשכת בזמן עומס (מונה ביצועים) |

### 7.8 Dumps של קריסות - P1, מאמץ S

1. במנהל: `SetUnhandledExceptionFilter` ו-`MiniDumpWriteDump` לתיקייה `%LOCALAPPDATA%\SparkMoE\crashes`.
2. בתהליכי llama-server: רישום WER LocalDumps לכל משתמש (`HKCU\Software\Microsoft\Windows\Windows Error Reporting\LocalDumps\llama-server.exe`) עם `DumpCount` מוגבל. רק באישור המשתמש בהגדרות, כי זה שינוי ברישום.
3. **ארכיון סמלים**: כל גרסה שמשוחררת שומרת את קבצי ה-PDB בארכיון (לא בחבילה), כדי שאפשר יהיה לפענח dump שמשתמש שולח.
4. הממשק מציג אחרי קריסה: "Spark Edge התאושש מקריסה. נשמר קובץ אבחון מקומי. רוצה לפתוח את התיקייה?"

---

## 8. ציר 3: מהירות הסקה ויעילות עיבוד

**מטרה**: להפוך את היתרון של ההזרמה מה-SSD ליתרון מהירות מורגש, ולהדביק את המתחרים כשהמודל נכנס כולו לזיכרון. כל שינוי נבחן מול שוויון logits ומול מדידה חוזרת.

**היחס לתוכנית הקיימת**: [PERFORMANCE_ACCELERATION_ACTION_PLAN.md](PERFORMANCE_ACCELERATION_ACTION_PLAN.md) (2026-09-01) מכילה רשימת פריטים מצוינת (M1 עד M5, PP1 עד PP6, IO1 עד IO7, K1 עד K5, TG1 עד TG7). בדיקת הקוד הנוכחי מראה שרוב הפריטים עדיין פתוחים (F14). הפרק הזה לא חוזר על כל הפרטים שם. הוא קובע סדר עדיפויות, מוסיף פריטים חדשים, ומגדיר תנאי קבלה ברמת מוצר.

### 8.1 תשתית מדידה - P0, מאמץ M

**מה להוסיף על M1 עד M5**:

1. **שכבות חומרת ייחוס** (כל מדידה מדווחת לפי שכבה):

| שכבה | מפרט מייצג | למה |
| --- | --- | --- |
| T1 | 8GB RAM, 4 ליבות, SSD SATA, בלי GPU | הרצפה. אם זה עובד כאן, זה עובד בכל מקום |
| T2 | 16GB RAM, i5-1235U (2P+8E), Iris Xe, NVMe Gen4 | המחשב הנוכחי של המפתח |
| T3 | 32GB RAM, RTX 4060 8GB, NVMe Gen4 | מחשב גיימינג נפוץ |
| T4 | 64GB RAM, RTX 4090 24GB, NVMe Gen5 | תחנת עבודה. כאן מתחרים מול LM Studio ו-Ollama בראש בראש |

2. **מודלי ייחוס**: Qwen3.6-35B-A3B IQ4_NL (קיים), Ling-3.0-tiny Q4_K_M (קיים), Gemma 4 26B-A4B Q4_0, מודל צפוף של 8B ב-Q4_K_M, ומודל MoE גדול (80B עד 120B) כשיש מקום בכונן.
3. **תאי עומס**: PP של 512, 2048, 8192 ו-32768 טוקנים. TG של 128 ו-512. שיחת סוכן מוקלטת (prefix קבוע של 20K וזנבות משתנים). כל תא בקר (cold) וחם (warm).
4. **פרוטוקול**: לפחות 5 חזרות, סדר הפוך בין הרצות, דיווח חציון וטווח בין-רבעוני, קירור בין הרצות כבדות.
5. **השוואה הוגנת למתחרים**: אותו קובץ GGUF, אותו הקשר, אותה הגדרת flash attention, אותו מספר threads. מתחרים נמדדים דרך ה-API שלהם (LM Studio ב-1234, Ollama ב-11434). התוצאות נשמרות כ-JSON עם provenance מלא.
6. **SparkBench**: יש במחשב מאגר בשם `SparkBench`. לחבר אליו את מנוע המדידה במקום לבנות חדש, ולהגדיר בו את התאים שלמעלה.
7. **לוח תוצאות**: דף סטטי שנבנה מקבצי ה-JSON, עם גרף לכל גרסה, כדי לראות רגרסיות.

**תנאי קבלה**: כל טענת ביצועים בהערות שחרור מפנה לקובץ תוצאות עם provenance מלא.

### 8.2 שיפורים בסיכון נמוך - P1, מאמץ S עד M

| פריט | תיאור | קבצים | סיכון |
| --- | --- | --- | --- |
| **8.2.1 הפרדת threads** | `generation_threads` ו-`prompt_threads` במקום `inference_threads`, עם הגירה (ערך ישן משמש לשניהם). אותו דבר ל-draft | `sparkmoe.cpp` (`model_profile`, `write_profile`), `SparkMoeModelSettings.svelte` | נמוך |
| **8.2.2 בחירת ליבות P** | `GetSystemCpuSetInformation` מחזיר `EfficiencyClass` לכל ליבה. במעבדי Intel 12 ומעלה להפעיל decode על ליבות P בלבד כברירת מחדל ניסיונית, דרך `--cpu-mask`, `--cpu-mask-batch` ו-`--cpu-strict` (קיימים ב-`common/arg.cpp:1521` ו-1541). ל-prefill אפשר מסכה אחרת שכוללת גם ליבות E | מודול חדש `hardware.{h,cpp}`, `write_profile` | נמוך, דורש מדידה |
| **8.2.3 ביטול EcoQoS** | ב-Windows 11, תהליך שאינו בחזית יכול לקבל EcoQoS ולרוץ על ליבות E בתדר נמוך. כשהמשתמש עובר ל-VS Code כדי לעבוד עם Claude Code, תהליך המודל מאט. פתרון: `SetProcessInformation(ProcessPowerThrottling)` עם `PROCESS_POWER_THROTTLING_EXECUTION_SPEED` כבוי לתהליכי המודל, כשמחוברים לחשמל | `supervisor.cpp` אחרי `CreateProcess` | נמוך. **פריט עם פוטנציאל השפעה גבוה במיוחד על T2** |
| **8.2.4 עדיפות תהליך** | `ABOVE_NORMAL_PRIORITY_CLASS` בזמן בקשה אינטראקטיבית, `BELOW_NORMAL` בזמן אצווה | `supervisor.cpp` | נמוך |
| **8.2.5 כיול batch ו-ubatch** | כפתור "בצע אופטימיזציה" שמריץ סריקה קצרה (PP של 512 ו-2048 עם ubatch של 32, 64, 128, 256) ושומר את הטוב ביותר בפרופיל | מנהל + `llama-bench` | נמוך |
| **8.2.6 KV מכומת** | אפשרות `q8_0` ל-K ול-V עם הסבר. ברירת מחדל בפרופיל סוכנים כשהזיכרון מוגבל | `write_profile` | נמוך. דורש מבחן איכות קצר |
| **8.2.7 flash attention** | לוודא שהמנהל לא דורס את ברירת המחדל `auto` של upstream, ולהציג בממשק אם הופעל בפועל | `write_profile`, `/sparkmoe/v1/config` | נמוך |
| **8.2.8 נעילת משקלים צפופים** | `--moe-dense-residency locked` כבר קיים. להציע אותו כשיש מספיק זיכרון, כדי ש-Windows לא יעביר משקלים צפופים לדיסק | ממשק | נמוך |

### 8.3 שכתוב הנתיב החם של ההזרמה - P1, מאמץ L

סדר הביצוע המומלץ, כל שלב עם מבחן שוויון logits ומדידה לפני ואחרי:

1. **IO1 - שימוש חוזר באירועים ובמאגרי bounce**: אירוע ו-`OVERLAPPED` אחד לכל worker ב-`moe-io-windows.cpp` (במקום `CreateEventW` לכל chunk בשורה 78). מאגר מיושר לכל worker ב-`moe-io-aligned.cpp`.
2. **IO2 - מאגר בקשות**: להחליף את `std::packaged_task` ו-`std::future` לכל קריאה (`moe-io-common.cpp:50`) במבנה בקשה מוקצה מראש עם מצב השלמה ו-condition variable משותף. לאחד את רכיבי gate, up ו-down של מומחה לבקשה לוגית אחת.
3. **IO3 - LRU גלובלי בזמן קבוע**: רשימה מקושרת פולשנית של ערכים שניתן לפנות, שמתעדכנת בפגיעה, בהשלמת טעינה, ב-pin ובשינוי lease. ספירת resident מצטברת. מחליף את הסריקה ב-`cache_budget::oldest()` (`moe-cache.cpp:21`).
4. **IO4 - שמירת דפים מוקצים**: הפרדה בין פינוי לוגי ל-decommit פיזי. decommit רק כשקיבולת עוברת בין שכבות או כשהתקציב קטן.
5. **resolve בלי הקצאות**: מערך צפוף של מזהה מומחה למיקום מקומי עם חותמות דור, במקום `unordered_map` (`moe-cache.cpp:365`). זיכרון scratch לכל שכבה.
6. **IO5 - איחוד קריאות**: בתוך tensor של שכבה, המומחים מסודרים לפי אינדקס. מומחים שנבחרו עם אינדקסים סמוכים נקראים בקריאה אחת. מיון לפי היסט בקובץ.
7. **IOCP** (אופציונלי, מאחורי דגל): backend של I/O completion port עם כמה קריאות בטיסה לכל worker. נשאר מאחורי דגל עד שמוכח שיפור מקצה לקצה.

**תנאי קבלה לכל השלב**: 1,886,208 ערכי logits זהים ב-Ling בכל המצבים. ירידה מדודה במספר קריאות מערכת לטוקן ובזמן ניהול המטמון לטוקן. אין רגרסיה ב-T2.

### 8.4 MoE רב-מעברי ל-Prefill (Multi-pass MoE) - P1/P2, מאמץ XL

**הבעיה**: לפי [MOE_PAGING.md](MOE_PAGING.md), כשה-microbatch יכול לבקש יותר מומחים ממה שיש slots, Spark Edge מקטין את ה-microbatch. בהתקנה של המשתמש ה-microbatch האפקטיבי ירד ל-32 (מתוך 128 שהתבקשו). microbatch קטן אומר GEMM לא יעיל, יותר מעברים על כל השכבות, ויותר קריאות חוזרות של אותם מומחים. זה כנראה גורם מרכזי ל-prefill האיטי שתועד ב-[LATENCY_INVESTIGATION.md](LATENCY_INVESTIGATION.md).

**הרעיון**: במקום להקטין את ה-microbatch, לעבד את שכבת ה-MoE בכמה מעברים:

1. לחשב את הניתוב לכל הטוקנים ב-ubatch גדול (למשל 512).
2. לקבץ את המומחים הנדרשים לקבוצות בגודל קיבולת ה-slots.
3. לכל קבוצה: לטעון את המומחים (ממוינים לפי היסט, עם איחוד קריאות), להריץ `MUL_MAT_ID` רק עבור הטוקנים שמנותבים אליהם, ולצבור את התוצאה.
4. בזמן שקבוצה אחת מחושבת, לטעון את הקבוצה הבאה (חפיפה, על בסיס תשתית ה-readiness הקיימת).

**למה זה מדויק**: הסכום הממושקל של יציאות המומחים לכל טוקן לא משתנה. רק סדר החישוב משתנה. צריך לאמת שהצבירה ב-FP32 נותנת תוצאה זהה בתוך הסבולת הקיימת (1e-4), ולתעד אם סדר הסכימה משנה ביטים.

**מצב קיצון: Sweep מלא**: כשהפרומפט ארוך מספיק כך שכמעט כל המומחים בשכבה נדרשים, עדיף לקרוא את כל ה-tensor של השכבה בקריאה רציפה אחת בקצב המקסימלי של ה-SSD. הסף נקבע לפי מדידה של הכונן (`sparkmoe-iobench` כבר מודד רציף מול אקראי).

**היכן בקוד**: `build_moe_ffn` ב-`src/llama-graph.cpp` (קובץ upstream, לכן השינוי חייב להיות מבודד ומסומן במלאי ה-patch-ים), `moe-integration.cpp`, `moe-paging.cpp`. ייתכן שיידרש op מותאם של GGML ל-CPU שמבצע את הלולאה, בדומה ל-callback של ה-readiness שכבר קיים.

**סיכון**: גבוה. נוגע בגרף ובקבצי upstream. **השפעה צפויה (השערה)**: גבוהה מאוד על prefill בכל מודל מוזרם. מומלץ להתחיל ב-prototype בענף ניסויים ולמדוד לפני החלטה.

### 8.5 מומחים חמים והתחלה חמה - P2, מאמץ M

1. טלמטריית ניתוב: היסטוגרמה של שימוש במומחים לכל שכבה, בנפרד ל-prefill ול-decode.
2. רשימת pin נלמדת לכל מודל, שנשמרת בקובץ צד (`<model-id>.experts.json`) רק אחרי אימות על קבוצת פרומפטים שלא שימשה ללמידה (כדי לא להתאים יתר על המידה). ה-API `llama_context_moe_paging_set_expert_pinned` כבר קיים.
3. **התחלה חמה**: בטעינת מודל, לקרוא מראש את המומחים החמים ברצף, כך שהבקשה הראשונה לא מתחילה ממטמון ריק.
4. מדיניות לפי שלב: ב-prefill עדיף LRU רגיל וקריאות רציפות. ב-decode עדיף לשמור מומחים חמים.

### 8.6 מתכנן שלוש-שכבות VRAM / RAM / SSD - P1, מאמץ L

**מצב קיים**: F8. ה-GPU לא בשימוש כברירת מחדל, וההמלצות מתעלמות ממנו.

**תכנון המתכנן**:

1. **קלט**: זיהוי חומרה (פרק 12.4), metadata של המודל (גודל משקלים צפופים, גודל מומחים, שכבות, ראשי KV), הקשר מבוקש, סוג KV, פרופיל (צ'אט או סוכן).
2. **סדר שיבוץ** (חמדני, עם הערכת עלות):
   - ל-VRAM: attention, משקלים צפופים, מומחים משותפים, KV. אחר כך מטמון מומחים ב-GPU (קיים ב-upstream כ-`--moe-cache-mib`).
   - ל-RAM: מומחים לפי חום, מטמון פרומפטים.
   - ל-SSD: כל השאר, דרך ההזרמה.
3. **מימוש**: להשתמש ב-upstream כמה שאפשר. `--fit` קיים ומופעל כברירת מחדל, אבל רק אם המנהל מפסיק לכתוב `n-gpu-layers = 0`. `--n-cpu-moe` ו-`-ot` קיימים. המתכנן מתרגם את התוכנית לדגלים האלה.
4. **תצוגה**: פס ויזואלי לפני טעינה שמראה כמה GB הולכים ל-VRAM, ל-RAM ול-SSD, והערכת מהירות.
5. **אימות**: לכל backend (CUDA, Vulkan, HIP, SYCL) נדרש מבחן שמוכיח שההזרמה עובדת עם offload חלקי, כמו שנדרש כבר ב-[SPARK_EDGE_WINDOWS.md](SPARK_EDGE_WINDOWS.md). עד אז, מצבי hybrid, overlap ו-prefetch נשארים CPU בלבד.
6. **Iris Xe ו-iGPU**: ניסוי נפרד דרך Vulkan או OpenVINO (`ggml/src/ggml-openvino` קיים בבסיס). בזיכרון משותף צריך לבדוק שאין העתקות כפולות.
7. **מחקר ארוך טווח (P3)**: DirectStorage לקריאה ישירה מה-SSD ל-VRAM בנתיב ה-GPU.

### 8.7 ספקולציה לפי עלות - P2, מאמץ M

1. **MTP אדפטיבי (TG4)**: למדוד זמן שנחסך בפועל, לא אחוז קבלה. להחליף רוחב בין 0 ל-3 עם היסטרזיס. בהתקנה של המשתמש נמדד 2.50 טוקנים לשנייה בלי MTP מול 2.35 עם, כלומר MTP הזיק.
2. **Prompt lookup לעריכת קוד**: סוכנים מעתיקים הרבה טקסט מהקלט לפלט (עריכת קבצים). lookup decoding נותן האצה גדולה במקרים כאלה בלי מודל draft. רק אחרי תיקון באג המטמון בין בקשות (`ngram-cache`, upstream #27852) ובדיקה עם תעבורה מגוונת.
3. **זיווג אוטומטי של draft**: זיהוי מודלים בספרייה עם אותו tokenizer והצעה לזווג. `is_draft_model` כבר מזהה draft.
4. **ויזואליזציה**: צביעת טוקנים שהתקבלו מה-draft בצ'אט, כמו `visualizeSpeculativeDecoding` של LM Studio.

### 8.8 שיפורים ספציפיים למודלים - P1, מאמץ S עד L

- **PP1**: backport של `09412af38` (QSA ב-Qwen3.8). קובץ אחד, סיכון נמוך.
- **K1**: גרעין AVX2 ל-IQ ב-prompt (`85c55223c`) עם שמירה על המתנת ה-readiness. סיכון גבוה, השפעה גבוהה על כימותי IQ.

### 8.9 קצב עדכון upstream ושער ביצועים - P1, מאמץ S לכל מחזור

1. `scripts/update-upstream.ps1` כבר יוצר מועמד ומריץ בדיקות. להריץ אותו כל שבועיים (משימה מתוזמנת מקומית).
2. להוסיף לשער המועמד: מדידת T2 קצרה (PP 512 ו-TG 128 על Ling) ודחייה אם יש רגרסיה מעל 5%.
3. דוח סחיפה אוטומטי: אילו קבצי upstream ב-patch-ים השתנו.

### 8.10 מסלול "Turbo" - מסחר באיכות - P3, מאמץ L

לפי סעיף 8.6 בתוכנית ההאצה: פחות מומחים מהנדרש, הפלת מומחים חלשים בהחטאה, החלפת מומחה לפי מטמון. כל אחד מאלה:

- מאחורי מתג נפרד עם התווית "משנה את פלט המודל".
- לעולם לא בפרופיל ברירת מחדל ולא בפרופיל סוכנים.
- עם מדידת איכות (perplexity ומשימות) לפני שמוצע למשתמשים.

## 9. ציר 4: API, מטמון וסוכנים

### 9.1 פרופיל "סוכנים" - P0, מאמץ M

**עדכון 2026-12-07 (גל 2)**: במקום פרופיל נפרד, הערכים האלה הם ברירת המחדל של כל המודלים: context shift כבוי, 32 נקודות שמירה, מטמון פרומפטים של 8GB ו-`cache-reuse` של 256, כמו ב-upstream. KV נשאר f16 כברירת מחדל. הנוסחה שלמטה הוחלפה במדידה של `llama-fit-params`, וההקשר האוטומטי הוא 32K עד 64K (עד 128K כשהמודל נכנס כולו לזיכרון). הפרטים, ההחלטות והנימוקים ב-[UPGRADE_PROGRESS.md](UPGRADE_PROGRESS.md), בסעיף של גל 2. מודל עזר לבקשות רקע והתקדמות טעינה עברו לגל 3.

| הגדרה | צ'אט (היום) | סוכנים (חדש) |
| --- | --- | --- |
| הקשר | 8192 | 32K ומעלה. חישוב אוטומטי לפי זיכרון, עם KV מסוג q8_0 |
| context shift | פעיל | **כבוי**. שגיאת `context_length_exceeded` במקום מחיקה שקטה |
| cache-ram | 0 | תקציב משותף עם מטמון המומחים (ראו 9.3) |
| ctx-checkpoints | 4 | מותאם למודלים היברידיים (Qwen3.5 ו-3.6) ולתבניות של סוכנים |
| בקשות רקע | נכנסות לאותו slot | מודל עזר קטן (1B עד 4B) לבקשות Haiku/כותרות, או slot שני מוגבל |
| טעינה | ממתינה 120 שניות | התקדמות טעינה כ-SSE, timeout לפי הערכה |

**חישוב הקשר בפרופיל סוכנים** (להחליף את הלוגיקה ב-`model_recommendation`):

```text
budget      = available_ram - reserve(max(1.5GB, total/8))
fixed       = dense_weights_resident + compute_buffers + runtime_overhead
kv_per_tok  = 2 * n_layers_attn * n_kv_heads * (k_dim + v_dim) * bytes(kv_type)
expert_min  = active_experts_per_layer * paged_layers * expert_bytes * safety(1.5)
prompt_cache= min(1024MB, 0.15 * budget)          (0 אם budget קטן)
ctx         = floor((budget - fixed - expert_min - prompt_cache) / kv_per_tok)
ctx         = clamp(ctx, 16384, min(trained_ctx, 131072)), מעוגל ל-1024
expert_cache= budget - fixed - ctx*kv_per_tok - prompt_cache
```

הערות:

1. במודלים היברידיים (Qwen3.5 ו-3.6 עם שכבות recurrent) רק שכבות ה-attention צורכות KV לפי אורך. הנוסחה צריכה להשתמש ב-`n_layers_attn` ולא בכל השכבות. החישוב הנוכחי משתמש ב-`block_count` ולכן מעריך KV גבוה מדי במודלים האלה ומקטין הקשר שלא לצורך.
2. אם ההקשר המחושב קטן מ-16K: להציג אזהרה "המודל הזה צפוף מדי בשביל סוכן קוד במחשב הזה" ולהציע KV q8_0, מודל קטן יותר, או הזרמה של יותר שכבות.
3. הערך שמועבר לסוכן הוא ההקשר **שנטען בפועל**, כמו `context_window.go` של Ollama.

### 9.2 Proxy בלי נעילה גלובלית

ראו 6.2. זה תנאי מקדים לכל השאר.

### 9.3 מטמון פרומפטים ו-KV פרסיסטנטי - P0/P1, מאמץ L

1. **מטמון RAM עם תקציב**: `cache-ram` = 256 עד 1024MiB לפי זיכרון, ובאותו גודל מורידים ממטמון המומחים. מודדים לפני שמשנים ברירת מחדל (פריט PP6). **עדכון 2026-12-07 (גל 2)**: תקרה של 8GB כמו ב-upstream, ולפחות עותק אחד של ההקשר המלא. במדיניות `hybrid` מטמון המומחים משאיל את הזיכרון רק בזמן שיש שיחה שמורה. במדיניות `lru` מטמון הפרומפטים מקבל נתח קבוע.
2. **`--cache-reuse`** כדי לנצל KV גם כשאמצע ההיסטוריה השתנה.
3. **ניתוב לפי סשן**: hash של פרומפט המערכת והכלים, או `metadata.user_id` של Anthropic, או `prompt_cache_key` של OpenAI, מנתב לאותו slot. הרעיון לקוח מ-`session_id` של llama-swap.
4. **KV על ה-SSD** (בידול מרכזי, גל 3.1): `--slot-save-path` קיים ב-upstream. שומרים את ה-KV של פרומפט המערכת של כל סוכן, עם מפתח של hash של הקידומת, המודל, הכימות, התבנית וה-build. בהפעלה חוזרת משחזרים מהדיסק בשניות במקום prefill של דקות.
5. **דיווח usage תקני**: `cache_read_input_tokens` ו-`cache_creation_input_tokens` ב-Anthropic, ו-`prompt_tokens_details.cached_tokens` ב-OpenAI. **עדכון 2026-12-07**: llama.cpp העדכני כבר מחזיר `cached_tokens` ב-OpenAI (גם ב-Responses) ו-`cache_read_input_tokens` ב-Anthropic, ובדיקות החוזה מוודאות זאת. חסר רק `cache_creation_input_tokens`.
6. **ניתוח Prefix Diff** (ראו 7.5).
7. **שכבות RAM ו-SSD למטמון הפרומפטים ולנקודות השמירה** (גל 3.1, נוסף ב-2026-12-07): מצב שנשמר ונגיש מיד נשאר ב-RAM, ומצב שנשמר רק ליתר ביטחון יורד ל-SSD, כך שמטמון המומחים מקבל יותר זיכרון. קריאה של 1 עד 2GB מ-NVMe לוקחת פחות משנייה, לעומת דקות של prefill. עקרונות:
    - **כתיבה מצטברת ובעדיפות I/O נמוכה**, כדי לא להתחרות בקריאת המומחים מאותו כונן.
    - **שמירה בין הפעלות**: אחרי הפעלה מחדש של המודל או של המחשב, השיחה משוחזרת מהדיסק.
    - **נקודות שמירה לפי שמירת החשיבה**: כשהלקוח שולח את בלוקי החשיבה חזרה (Claude Code, ובמנוע `--reasoning-preserve`), הפרומפט רק מתארך ואין חזרה אחורה, ולכן מספיקה בזיכרון נקודה אחת קרובה לסוף, והשאר על הדיסק. כשהחשיבה נמחקת מההיסטוריה, כל סבב חוזר לנקודה האחרונה לפני תשובת המודל, והיא חייבת להישאר ב-RAM. ההחלטה לפי מדידה (בדיקה 2.9 ב-[REAL_MODEL_CHECKS_HE.md](REAL_MODEL_CHECKS_HE.md)).
    - **הגנה על נקודת הקידומת**: הנקודה שבסוף פרומפט המערכת והכלים לא נמחקת בדילול, כי כל סשן חדש של אותו סוכן מתחיל ממנה.

### 9.4 מקביליות עם הזרמה - P1, מאמץ XL

**למה זה קשה**: לפי [ARCHITECTURE.md](ARCHITECTURE.md), מצב explicit דורש slot יחיד כי משך החיים של slots במטמון לא אומת עם כמה רצפים. כשבאותו ubatch יש טוקנים משני רצפים, כל רצף מבקש מומחים אחרים, ומספר המומחים הייחודיים גדל.

**תכנון בשלבים**:

1. **שלב א' (P0, מאמץ M) - מודל עזר**: `models-max = 2`, כשהמודל השני קטן (1B עד 4B, resident). בקשות רקע מנותבות אליו. ב-Claude Code זה `ANTHROPIC_DEFAULT_HAIKU_MODEL`. ב-SmartiAI ובמנהל: כותרת `X-Spark-Priority: background` או מודל מוגדר לכותרות. לא דורש שינוי במנוע.
2. **שלב ב' (P1, מאמץ L) - שני slots עם תור עדיפויות**: `parallel = 2` עם KV מאוחד (`--kv-unified`, ו-`--kv-unified-per-slot` קיים ב-upstream). המנוע מקבל ubatch שיכול להכיל שני רצפים. המטמון משתמש ב-leases הקיימים כדי שמומחה פעיל לא יפונה. נדרש: הרחבת חישוב הקיבולת לשני רצפים, ומבחני שוויון logits כשהרצפים רצים יחד מול כל אחד לבד (עם אותו microbatch, כמו שהתיעוד כבר מזהיר).
3. **שלב ג' (P2) - N slots** עם continuous batching מלא, רק אחרי שהשלב השני הוכח במדידה ובשוויון.

**עד אז**: במצבי OS ו-resident (מודלים שנכנסים לזיכרון) מאפשרים `parallel` גבוה יותר כבר עכשיו, כמו שהקוד מתיר.

### 9.5 בקשות ארוכות - P0, מאמץ S

timeout לפי סוג הבקשה. בבקשות זורמות סומכים על ה-ping של upstream (30 שניות). בבקשות לא-זורמות שולחים רווחים מובילים (JSON תקין) כ-keepalive, או מחזירים שגיאה מפורשת. ניתן להגדיר.

### 9.6 חוויית טעינה לסוכנים - P1, מאמץ M

אירועי "טוען מודל X%" בתוך הזרם, כמו `sendLoadingState` של llama-swap, ונקודת קצה SSE להתקדמות טעינה.

### 9.7 שכבות תאימות API - P1, מאמץ L

- **Anthropic**: מעטפת שגיאות, `count_tokens`, בלוקי thinking, הזרמת tool_use, קבלת `x-api-key` ו-`anthropic-version`.
- **OpenAI Responses**: כולל `/v1/responses/compact` ש-Codex צריך (מימוש לדוגמה: `ollama/server/responses_compact.go`).
- **אמולציית Ollama**: `/api/tags`, `/api/show`, `/api/chat`, `/api/generate`, `/api/ps`, `/api/version`, `/api/embed`. כך עובדים VS Code Copilot, Open WebUI, n8n ו-Obsidian.
- **אמולציית REST של LM Studio**: `/api/v1/models`, `/api/v1/chat` עם אירועי `prompt_processing.progress`, `/api/v1/models/load`. כך SmartiAI ואפליקציות של LM Studio עובדות בלי שינוי.
- בדיקות חוזה לכל פרוטוקול, מהקלטות של לקוחות אמיתיים.

### 9.8 ניהול הקשר ואיכות כלים - P1, מאמץ M

`context_length` אמיתי ב-`/v1/models`. חבילת בדיקות קריאת כלים לכל משפחת מודלים (כלי בודד, כלים במקביל, JSON מקונן, הזרמת ארגומנטים). grammar עצל לארגומנטים של כלים. מיפוי `reasoning_effort` ו-`thinking.budget_tokens` ו-`think` בין הפרוטוקולים.

### 9.9 מרכז הפעלת סוכנים (Launch Hub) - P0/P1, מאמץ L

1. **Claude Code (P0)**: להחיל את רשימת המשתנים מנספח ג', להסיר את `ANTHROPIC_API_KEY` הכפול, להעביר את חלון ההקשר שהמודל **באמת** נטען איתו (כמו `context_window.go` של Ollama), ו-`API_TIMEOUT_MS` גבוה.
2. **מחברים חדשים**: OpenClaw (כתיבה ממוזגת ל-`~/.openclaw/openclaw.json` עם `api: "openai-responses"`, `contextWindow`, `maxTokens`, `reasoning`, `input`, וגיבוי), Claude Desktop, Codex App, Cline, VS Code, Aider, Zed, Pi, Kimi, Qwen Code, SmartiAI.
3. **אימות אחרי הגדרה**: סבב אמיתי אחד של קריאת כלי. תג "מוכן לסוכנים" למודל שעבר.
4. **ניהול**: preview של diff, החלה, הפעלה, rollback (התשתית של גיבוי ב-`connections.cpp` כבר קיימת).

**מטריצת מחברים**:

| סוכן | פרוטוקול | אופן הגדרה | הפעלה | עדיפות | הערות |
| --- | --- | --- | --- | --- | --- |
| Claude Code | Anthropic Messages | משתני סביבה לתהליך (נספח ג') | נייטיב | P0 | להסיר את התווית "ניסיוני" אחרי שחבילת בדיקות הסוכנים עוברת |
| Claude Desktop | Anthropic (3P inference) | קובץ תצורה של Claude Desktop (מימוש לדוגמה: `ollama/cmd/launch/claude_desktop.go`) | ידני או נייטיב | P2 | לבדוק את מנגנון הספקים הנוכחי של Claude Desktop |
| Codex CLI | Responses + `compact` | `--config` לתהליך (קיים) | נייטיב (קיים) | P0 | להוסיף `/v1/responses/compact` (9.7) |
| Codex App | Responses | פרופיל (מימוש לדוגמה: `codex_app.go`, `codex_app_profile.go`) | ידני | P2 | |
| OpenClaw | Responses | מיזוג ל-`~/.openclaw/openclaw.json` עם גיבוי (`openclaw.go`) | `openclaw` | P1 | מודל טעון תמיד (pin), הקשר גדול, `reasoning` לפי יכולת |
| OpenCode 1 ו-2 | OpenAI | קיים | קיים | P1 | לאמת את טעינת התצורה המבודדת של גרסה 2 |
| SmartiAI | Spark Edge native / LM Studio REST | הגדרת `local_server_url` ו-kind | SmartiAI | P1 | ראו 9.10 |
| Continue | OpenAI | יצוא YAML (קיים) | ידני | P2 | |
| Cline / Roo / Kilo | OpenAI או Ollama | הגדרות VS Code (`cline.go`) | ידני | P2 | אמולציית Ollama פותרת את רובם |
| VS Code Copilot (BYOK) | Ollama / OpenAI-compatible | הגדרות VS Code (`vscode.go`, `copilot.go`) | ידני | P2 | |
| Aider, Zed, JetBrains AI | OpenAI / Ollama | יצוא תצורה | ידני | P3 | |
| Pi, Kimi Code, Qwen Code, Droid, Hermes | שונים | לפי `ollama/cmd/launch/*.go` | שונה | P3 | |
| Open WebUI, n8n, AnythingLLM | OpenAI / Ollama | הוראות | ידני | P3 | עובדים מיד עם אמולציית Ollama |

**בדיקת "מוכן לסוכנים"** לכל זוג מודל וסוכן:

1. קריאת כלי אחת עם ארגומנטים פשוטים.
2. שתי קריאות כלים במקביל.
3. עריכת קובץ קטן בתיקיית בדיקה זמנית.
4. רב-סבב: שלושה סבבים עם היסטוריית כלים.
5. בקשה שנייה עם אותו פרומפט מערכת, ובדיקה שהמטמון נפגע.

התוצאה נשמרת בספרייה ומוצגת כתג. אם בדיקה נכשלת, מוצגת הסיבה (למשל "המודל לא מחזיר קריאות כלים בפורמט שהתבנית מזהה").

### 9.10 SmartiAI כשותף מדרגה ראשונה - P1, מאמץ M

1. לאמת את F19 (זיהוי `/props` דרך המנהל).
2. נקודת קצה `GET /sparkedge/v1/capabilities` שמחזירה גרסה, פרוטוקולים, התקדמות prefill, תקציב חשיבה, MCP בצד שרת ו-KV פרסיסטנטי.
3. ב-SmartiAI להוסיף `kind: "sparkedge"`, או להסתמך על אמולציית LM Studio (9.7).
4. `return_progress` גם ב-`/v1/chat/completions`, כדי שלא יהיה צורך ב-`/apply-template` ו-`/completion`.

### 9.11 גילוי, CLI ומצב ללא ממשק - P2, מאמץ M

קובץ `endpoint.json` עם הפורט והמפתח, CLI בשם `spark` (ls, ps, load, unload, get, logs, bench, doctor, launch), שירות רקע בלי ממשק כמו `llmster`, ופרוטוקול `spark-edge://`.

## 10. ציר 5: MCP, כלים ותוספים

**מטרה**: מארח MCP אחד ומרכזי שמשרת את הממשק, את ה-API ואת SmartiAI, ותומך בכל שרת MCP שעובד ב-Claude Desktop, ב-Cursor או ב-LM Studio, בלי שהמשתמש יצטרך להתקין Node או Python.

### 10.1 מצב קיים

| רכיב | מה קיים | מה חסר |
| --- | --- | --- |
| ממשק (`tools/ui/src/lib/services/mcp.service.ts`) | Streamable HTTP, SSE ו-WebSocket מהדפדפן, ניטור בריאות, משאבים, עמוד `mcp-servers` | stdio (הדפדפן לא יכול להריץ תהליכים), OAuth מלא, ניהול מרכזי |
| שרת upstream (`tools/server/server-mcp.cpp`) | stdio, פורמט `mcpServers` של Cursor, timeout לכל כלי, הפעלה לפי דרישה, כלים בשם `<server>_<tool>` | המנהל לא מעביר `--mcp-servers-config`. אין ממשק לניהול. אין HTTP |
| כלים מובנים upstream (`server-tools.cpp`) | read_file, grep, glob, exec_shell, write_file, edit_file, וריצה ב-docker/podman/ssh | לא מחווט במנהל, ואין sandbox מקומי ל-Windows |
| CORS proxy upstream | `--ui-mcp-proxy` | לא מחווט |

### 10.2 ארכיטקטורה מוצעת

```mermaid
flowchart LR
    UI["ממשק הצ'אט"] -->|/api/mcp/*| HOST
    API["לקוחות API<br/>SmartiAI, סקריפטים"] -->|server-side tools, opt-in| HOST
    subgraph Manager["SparkMoE.exe"]
        HOST["MCP Host<br/>mcp-host.{h,cpp}"]
        PERM["מנוע הרשאות ואישורים"]
        AUDIT["יומן ביקורת"]
        RT["bun.exe / uv.exe מצורפים"]
    end
    HOST --> PERM
    HOST --> AUDIT
    HOST -->|stdio| S1["שרת MCP מקומי<br/>npx / uvx / exe"]
    HOST -->|Streamable HTTP + OAuth| S2["שרת MCP מרוחק"]
    RT -.-> S1
```

**החלטת תכנון**: המארח יושב במנהל (ולא בתהליך המודל) כי:

1. הוא צריך לחיות גם כשאין מודל טעון.
2. אותם שרתים משמשים כמה מודלים וכמה לקוחות.
3. הרשאות ואישורים הם עניין של המשתמש, לא של המודל.

אפשר לנצל את קוד ה-transport של `server-mcp.cpp` (מסגור NDJSON, הפעלת תהליכים, handshake) כספרייה, או לכתוב מחדש במודול של Spark Edge. מומלץ להתחיל משימוש חוזר כדי לא לשכפל לוגיקה.

### 10.3 תצורה ויבוא - P1, מאמץ M

1. **קובץ `mcp.json`** ב-`%LOCALAPPDATA%\SparkMoE\mcp.json`, בפורמט `mcpServers` הסטנדרטי (`command`, `args`, `env`, `cwd`, או `url` ו-`headers`). זה אותו פורמט של Claude Desktop, Cursor, LM Studio ו-Jan.
2. **יבוא בלחיצה**: זיהוי קבצים קיימים והצעה לייבא:
   - Claude Desktop: `%APPDATA%\Claude\claude_desktop_config.json`
   - Cursor: `%USERPROFILE%\.cursor\mcp.json`
   - LM Studio: `%USERPROFILE%\.cache\lm-studio\mcp.json` (במחשב הזה יש 10 שרתים מוגדרים)
   - VS Code: `.vscode/mcp.json` בפרויקט, והגדרות המשתמש
   - Jan: `%APPDATA%\Jan\data\mcp_config.json`
3. **סודות**: ערכי `env` ו-`headers` שנראים כמו מפתחות נשמרים ב-Windows Credential Manager (או DPAPI) ולא בטקסט גלוי. בקובץ נשמרת הפניה בלבד.
4. **עורך בממשק**: טופס עם ולידציה, ועורך JSON גולמי למתקדמים.

### 10.4 Runtimes מצורפים - P1, מאמץ M

כמו ב-Jan (`core/mcp/helpers.rs`):

1. לצרף `bun.exe` ו-`uv.exe` בגרסאות נעולות, עם SHA-256 ב-manifest הקיים של החבילה.
2. פקודת `npx` מתורגמת ל-`bun x`, ו-`uvx` ל-`uv tool run` עם תיקיית cache תחת נתוני Spark Edge.
3. אם ההפעלה המתורגמת נכשלת: נפילה ל-`npx`/`uvx` של המערכת, עם רישום stderr בלוג של השרת.
4. **שיקול גודל**: bun ו-uv יחד מוסיפים עשרות MB. אפשרות: להוריד אותם רק בשימוש הראשון ב-MCP, עם אימות hash. מומלץ: הורדה לפי דרישה כדי לשמור על מתקין קטן.

### 10.5 כיסוי המפרט - P1/P2, מאמץ L

| יכולת MCP | עדיפות | הערה |
| --- | --- | --- |
| tools (כולל structured output ו-annotations) | P1 | `readOnlyHint` ו-`destructiveHint` מזינים את מנוע ההרשאות |
| תוכן תמונה ואודיו בתוצאות כלים | P1 | למודלי ראייה. Jan ו-LM Studio הוסיפו לאחרונה |
| progress ו-cancellation | P1 | כפתור עצירה מבטל גם כלי שרץ (כמו ב-Jan 0.8.7) |
| resources ו-resource links | P2 | הממשק כבר תומך חלקית (`stores/mcp/resources.svelte.ts`) |
| prompts | P2 | כפקודות slash בצ'אט |
| **sampling** | P2 | שרת MCP מבקש מה-LLM לייצר טקסט. Spark Edge מנתב לבקשה למודל מקומי. יתרון ייחודי: sampling בחינם ופרטי |
| elicitation | P2 | השרת מבקש קלט מהמשתמש. מוצג כטופס בצ'אט |
| roots | P2 | תיקיות הפרויקט שהשרת רשאי לגעת בהן |
| logging | P2 | מוזן ללוג המובנה |
| OAuth 2.1 עם PKCE לשרתים מרוחקים | P1 | כולל רענון טוקנים ושמירה מוצפנת |
| מעקב אחרי גרסת המפרט | מתמשך | בדיקת תאימות בכל עדכון של `@modelcontextprotocol/sdk` |

### 10.6 כלים רבים בהקשר קטן - P1, מאמץ M

**הבעיה**: 10 שרתי MCP עם 60 כלים יכולים לתפוס 15 עד 25 אלף טוקנים של הגדרות. במודל מקומי עם הקשר של 32K זה רוב ההקשר, וכל טוקן הוא גם זמן prefill.

**פתרונות, לפי סדר**:

1. **טעינה לפי דרישה של שרתים** (LM Studio 0.4.0): שרת עולה רק כשכלי שלו נבחר.
2. **בחירה ידנית לכל שיחה**: תפריט כלים בצ'אט (קיים חלקית ב-`ChatFormActionAddToolsSubmenu.svelte`).
3. **חיפוש כלים**: כלי-על אחד `search_tools(query)` שמחזיר את ההגדרות הרלוונטיות בלבד, בדומה ל-deferred tool loading של Claude Code (ש-Ollama תומך בו מ-v0.40.17).
4. **בחירה סמנטית**: embeddings של תיאורי הכלים (מודל embeddings קטן, upstream תומך ב-`/v1/embeddings`), והזרקת k הכלים הרלוונטיים לכל סבב.
5. **יציבות קידומת**: סדר הכלים חייב להיות דטרמיניסטי ויציב בין בקשות. אחרת מטמון ה-KV נשבר. בדיקה בסגנון `prefix_stability.rs`.

### 10.7 הרשאות, בטיחות וביקורת - P1, מאמץ M

1. **מצבי אישור לכל כלי ולכל שרת**: תמיד לשאול, אישור אוטומטי לקריאה בלבד, תמיד לאשר. דפוסי דילוג כמו `chat.skipToolConfirmationPatterns` של LM Studio.
2. **הקשר מלא בבקשת אישור**: שם הכלי, השרת, הארגומנטים בפורמט קריא, וסימון אם הכלי מסומן כהרסני.
3. **יומן ביקורת**: כל קריאת כלי נרשמת (שרת, כלי, זמן, משך, תוצאה: הצלחה, כשל, נדחה). ארגומנטים ותוצאות רק אם רישום תוכן מופעל.
4. **קיצוץ פלט** (Jan `truncate.rs`): ברירת מחדל של 20,000 תווים, עם הודעה מפורשת למודל.
5. **בידוד**: כלי shell וכתיבה רצים בתיקיית עבודה מוגדרת, בלי לעקוב אחרי קישורים סימבוליים החוצה (כמו התיקון ב-Jan 0.8.8). אפשרות לריצה ב-Windows Sandbox או ב-AppContainer (מחקר, P3), ושימוש ב-`--tools-runtime docker:` של upstream למי שיש Docker.
6. **הזרקת פרומפט**: תוצאות כלים מסומנות כלא-מהימנות בתבנית, ומחרוזות שמנסות לשנות הוראות מסומנות בממשק.

### 10.8 כלים בצד שרת ללקוחות API - P2, מאמץ M

כמו ב-Jan 0.8.8 וב-`/api/v1/chat` של LM Studio: לקוח API יכול לבקש מ-Spark Edge להריץ כלי MCP בעצמו. כבוי כברירת מחדל, מופעל לכל מפתח הרשאה בנפרד. שימושי ל-SmartiAI ולסקריפטים פשוטים.

### 10.9 Spark Edge כשרת MCP - P2, מאמץ S

כמו `mcpserver` של llama-swap: לחשוף כלים כמו `list_models`, `load_model`, `ask_local_model`, `benchmark_model`, `get_status`. כך Claude Code (עם מודל ענן) יכול להאציל משימות פרטיות או זולות למודל מקומי.

### 10.10 קטלוג שרתים - P2, מאמץ M

חיפוש ב-MCP Registry הרשמי, עם מידע על מקור, הרשאות נדרשות וסוג הפעלה. התקנה בלחיצה שכותבת ל-`mcp.json` אחרי אישור.

### 10.11 כלים מובנים - P2, מאמץ M

| כלי | מימוש | פרטיות |
| --- | --- | --- |
| חיפוש ברשת | ספק לבחירת המשתמש (SearXNG מקומי, Brave, Tavily) עם מפתח של המשתמש | כבוי כברירת מחדל |
| fetch | הורדת דף והמרה ל-Markdown, עם קיצוץ להקשר | כבוי כברירת מחדל |
| קבצים בתיקיית עבודה | כלים מובנים של upstream | רק בתיקייה שנבחרה |
| הרצת קוד | JS ב-sandbox שכבר קיים בממשק (`sandbox-worker.js`), ו-Python דרך uv בסביבה מבודדת | מקומי |
| RAG | ראו 14.3 | מקומי |

---

## 11. ציר 6: עיצוב וחוויית משתמש

**מטרה**: חוויה ברמת LM Studio ומעליה, עם עברית ו-RTL מושלמים, וחוויה שמתאימה גם למתחילים וגם למפתחים.

### 11.1 מערכת עיצוב - P1, מאמץ M

1. **אסימוני עיצוב**: צבעים, מרווחים, רדיוסים, צללים וטיפוגרפיה במקום אחד (`app.css` כבר משתמש ב-Tailwind 4 וב-CSS variables). מצב בהיר, כהה וניגודיות גבוהה.
2. **טיפוגרפיה**: גופן עברי משתנה (Assistant, Heebo או Rubik) עם Inter ללטינית, וגופן monospace שתומך בעברית לבלוקי קוד מעורבים. גופנים מוטמעים מקומית, בלי Google Fonts בזמן ריצה.
3. **RTL-first**: רק CSS logical properties (`margin-inline-start` ולא `margin-left`). כלל lint שמזהה מאפיינים פיזיים.
4. **מראה Windows 11**: חלון WebView2 עם רקע Mica (`DwmSetWindowAttribute` עם `DWMWA_SYSTEMBACKDROP_TYPE`), שורת כותרת מותאמת, פינות מעוגלות, ותמיכה ב-Snap Layouts.
5. **Storybook** כבר מוגדר ב-`package.json`. להשתמש בו לכל רכיב חדש, כולל תצוגת RTL.

### 11.2 ארכיטקטורת מידע - P1, מאמץ L

```text
סרגל צד
├── צ'אט              שיחות, פרויקטים, חיפוש
├── מודלים            ספרייה | גילוי | הורדות | מנועים
├── סוכנים            Launch Hub, חיבורים, בדיקות תאימות
├── MCP וכלים         שרתים, הרשאות, יומן ביקורת
├── שרת ו-API          כתובות, מפתחות, רשת, דוגמאות קוד
├── פעילות            בקשות, לוגים, Mission Control
└── הגדרות            כללי, מראה, פרטיות, מתקדם
```

היום הגדרות Spark Edge יושבות בעמוד אחד גדול (`routes/sparkmoe/+page.svelte`). הפירוק לעמודים יקטין גם את הקבצים.

**רמות מורכבות**: בסיסי (מסתיר הגדרות מנוע), מתקדם, ומפתח (כל הכפתורים, נתוני debug). כמו `userInterfaceComplexityLevel` של LM Studio.

### 11.3 אשף התחלה - P1, מאמץ M

1. **סריקת חומרה** (10 שניות): RAM, CPU, GPU, סוג הכונן ומהירותו (בדיקה קצרה עם `sparkmoe-iobench`).
2. **"מה אפשר להריץ אצלך"**: שלוש המלצות (מהיר, מאוזן, הכי חכם) עם גודל הורדה, הערכת מהירות, ותג "דרך SSD" כשרלוונטי.
3. **הורדה ושיחה ראשונה**: בזמן ההורדה, הסבר קצר על המוצר. בסיום, שיחה ראשונה עם הודעת פתיחה.
4. **אופציונלי**: חיבור סוכן (Claude Code, SmartiAI) או ייבוא מודלים קיימים מ-LM Studio, Ollama ו-Jan.

### 11.4 חוויית טעינה - P1, מאמץ S

1. פס הערכה לפני טעינה (VRAM, RAM, SSD) עם ציון "נכנס בנוחות", "צפוף" או "דרך SSD".
2. התקדמות טעינה בשלבים: קריאת metadata, הקצאה, טעינת משקלים צפופים, אינדקס מומחים, חימום. עם כפתור ביטול.
3. "למה זה איטי?" בלחיצה: הסבר לפי הנתונים בפועל.

### 11.5 חוויית צ'אט - P1/P2, מאמץ L

| יכולת | עדיפות | הערה |
| --- | --- | --- |
| כרטיס מנוע לכל הודעה: TTFT, טוקנים לשנייה, פגיעה במטמון, MB מה-SSD, קבלת MTP | P1 | הנתונים יגיעו מ-`spark_timings` (7.4) |
| `dir="auto"` לכל הודעה ו-`<bdi>` לקטעים מעורבים | P1 | פותר את בעיית עברית וקוד באותה שורה |
| Split view להשוואת שני מודלים על אותו פרומפט | P2 | LM Studio 0.4.0 |
| ענפי שיחה (עריכה יוצרת ענף, ניווט בין ענפים) | P2 | |
| פרויקטים: תיקייה עם הוראות קבועות, קבצים ומודל ברירת מחדל | P2 | Jan ו-LM Studio |
| ספריית פרומפטים ו-presets | P2 | |
| תצוגת artifacts: HTML, SVG, Mermaid | P2 | ב-iframe מבודד |
| קלט קולי והקראה | P2 | upstream `/v1/audio/transcriptions` ו-`/v1/audio/speech` |
| תמונות עם הגבלת גודל ושינוי ממדים אוטומטי | P1 | Jan 0.8.7 ו-LM Studio |
| ייצוא ל-Markdown, PDF ו-DOCX עם RTL נכון | P2 | |
| חיפוש בכל השיחות וסל מחזור | P2 | LM Studio |
| העברת שיחות בין דפדפן ל-WebView2 | P1 | היום רק ייצוא וייבוא ידני |

### 11.6 נגישות - P1, מאמץ M

1. יעד: WCAG 2.2 רמה AA.
2. בדיקה עם NVDA ו-Narrator בעברית, כולל הכרזה על טוקנים חדשים בזרם (בקצב סביר, `aria-live="polite"` עם צבירה).
3. ניווט מלא במקלדת, סדר focus הגיוני, קיצורי מקלדת מתועדים.
4. תמיכה ב-`prefers-reduced-motion` ובהגדלת טקסט עד 200%.
5. `@storybook/addon-a11y` כבר מותקן. להפעיל אותו ב-CI.

### 11.7 לוקליזציה - P2, מאמץ M

1. היום יש רק `he.json`, והאנגלית מוטמעת בקוד. להוציא את כל המחרוזות ל-`en.json`.
2. ICU MessageFormat לרבים ולמגדר.
3. פתיחה לתרגומי קהילה: ערבית (RTL נוסף, תועלת גבוהה), רוסית, צרפתית, ספרדית.
4. הודעות השגיאה מקובץ הקודים (7.1) מתורגמות באותו מנגנון.

### 11.8 שילוב ב-Windows - P2, מאמץ M

| יכולת | API |
| --- | --- |
| התראות toast: הורדה הסתיימה, מודל נטען, סוכן סיים | `ToastNotificationManager` (דורש AUMID על קיצור הדרך. המתקין מוסיף אותו מגל UI-10) |
| התקדמות ב-taskbar בזמן טעינה והורדה | `ITaskbarList3::SetProgressValue` |
| Jump list: מודלים אחרונים, שיחה חדשה | `ICustomDestinationList` |
| מקש קיצור גלובלי ל-Quick Ask (חלון קטן מעל כל אפליקציה) | `RegisterHotKey` |
| "שאל את Spark Edge על הטקסט המסומן" מכל אפליקציה | UI Automation (`TextPattern`) או העתקה, באישור |
| שיוך קבצי `.gguf`: פתיחה מציגה metadata והצעה להוסיף לספרייה | רישום שיוך במתקין |
| תפריט הקשר ב-Explorer: "הוסף לספריית Spark Edge" | פעולה ברישום (verb). ב-Windows 11 היא תחת "הצג אפשרויות נוספות". כניסה לתפריט הראשון דורשת `IExplorerCommand` בחבילה חתומה |
| פרוטוקול `spark-edge://` לקישורים עמוקים | רישום URL protocol במתקין |

בוצע בגל UI-10 ([UI10_PLAN_HE.md](UI10_PLAN_HE.md)), חוץ מ"שאל על הטקסט המסומן".

---

## 12. ציר 7: ספריית מודלים, הורדות וחומרה

### 12.1 ספרייה - P1, מאמץ M

1. **כמה תיקיות מודלים** במקום אחת, עם ניטור שינויים לכל אחת.
2. **שימוש משותף במודלים של מתחרים בלי שכפול**:
   - LM Studio: `~/.cache/lm-studio/models/<publisher>/<repo>/*.gguf` (במחשב הזה תיקיית ההורדות של LM Studio מוגדרת ל-`C:\models`, אותה תיקייה ש-Spark Edge משתמש בה).
   - Ollama: blobs לפי digest ו-manifests. אפשר לקרוא את ה-manifest ולהפנות ל-blob כקובץ GGUF (צריך לבדוק שהוא GGUF תקין ולא פורמט אחר).
   - Jan: `%APPDATA%\Jan\data\llamacpp\models`.
3. **זיהוי כפילויות** לפי hash חלקי (8MB ראשונים וגודל) ואז מלא לפי דרישה.
4. **תגיות, הערות, מועדפים** (מועדפים כבר קיימים), ומיון לפי שימוש אחרון.

### 12.2 גילוי והורדה - P1, מאמץ L

**מצב קיים** (F16): חיפוש של 20 תוצאות לפי הורדות, הדבקת קישור, השהיה והמשך (כולל `If-Range`).

**תכנון**:

1. **קטלוג מוצג**: קובץ JSON חתום שמתפרסם עם הגרסאות (בלי צורך בשרת), עם קטגוריות: לחומרה חלשה, קוד וסוכנים, עברית (למשל משפחת DictaLM), ראייה, חשיבה, "מוכן להזרמה". לכל מודל: כימות מומלץ לכל שכבת חומרה, הקשר מומלץ, רישיון, ויכולות.
2. **תג התאמה לחומרה** לכל קובץ בתוצאות החיפוש: "נכנס ל-RAM", "נכנס עם הזרמה מ-SSD", "גדול מדי לכונן", עם הערכת מהירות לפי מודל ביצועים פשוט שמכויל מתוצאות benchmark מקומיות.
3. **בוחר כימות עם הסבר**: Q4_K_M מול IQ4_NL מול Q8_0, בשפה פשוטה.
4. **mmproj וקבצי MTP**: זיהוי וזיווג אוטומטי בהורדה. היום הזיווג נקרא מתוך preset (`LLAMA_ARG_MMPROJ`).
5. **אימות SHA-256**: ה-API של Hugging Face מחזיר `lfs.sha256` לכל קובץ. לאמת בסוף ההורדה ולהציג תג "אומת".
6. **תור הורדות** עם הגבלת רוחב פס, הורדה בשעות מוגדרות, והמשך אחרי הפעלה מחדש.
7. **מודלים מוגבלים**: זיהוי של מודל שדורש אישור תנאים ב-HF והפניה לדף, עם טוקן HF שמור ב-Credential Manager.
8. **רישיונות**: הצגת רישיון המודל לפני ההורדה (`docs/MODEL_LICENSES.md` קיים).

### 12.3 מפקח GGUF ותבניות - P2, מאמץ M

1. תצוגת metadata ו-tensors, כולל זיהוי פריסת מומחים ותג "מוכן להזרמה מ-SSD" (לפי `moe-model-index`).
2. **תבנית צ'אט**: צפייה, עריכה ושמירה כ-override לכל מודל (llama-server תומך ב-`--chat-template-file`). בדיקה חיה: הזנת הודעות וכלים לדוגמה והצגת הפרומפט המעובד (`/apply-template` קיים).
3. בדיקת tokenizer: כמה טוקנים לכל מילה בעברית ובאנגלית. נתון חשוב לבחירת מודל לעברית.
4. זיהוי יכולות: כלים, חשיבה, ראייה, ראשי MTP.

### 12.4 זיהוי חומרה - P1, מאמץ M

מודול חדש `tools/sparkmoe/hardware.{h,cpp}`:

| רכיב | שיטה |
| --- | --- |
| CPU: דגם, ISA, ליבות P ו-E, מטמון | `__cpuid`, `GetLogicalProcessorInformationEx`, `GetSystemCpuSetInformation` |
| RAM: גודל, מהירות, ערוצים | `GlobalMemoryStatusEx`, WMI `Win32_PhysicalMemory` |
| GPU: דגם, VRAM ייעודי ומשותף, דרייבר | DXGI `IDXGIAdapter3::QueryVideoMemoryInfo` |
| NPU | זיהוי התקן (Intel NPU, AMD XDNA, Qualcomm Hexagon) לצורך הצגה ומחקר |
| כונן של כל תיקיית מודלים | `IOCTL_STORAGE_QUERY_PROPERTY` (סוג, seek penalty), בדיקת קריאה קצרה |
| חשמל וחום | מקור חשמל, תוכנית חשמל, ירידת תדר |

הנתונים משמשים את ההמלצות, את המתכנן (8.6), את Doctor (7.7) ואת חבילת התמיכה.

### 12.5 מנועים ובחירה אוטומטית - P1, מאמץ L

1. **מטריצת מנועים**: CPU (AVX2, AVX-512, כללי), Vulkan (עובד כמעט בכל GPU), CUDA 12 ו-13, HIP ל-AMD, SYCL ל-Intel Arc, OpenVINO ל-Intel iGPU ו-NPU. `scripts/build-windows.ps1` כבר מקבל `-Backend`.
2. **בחירה אוטומטית**: לפי החומרה שזוהתה, עם בדיקת benchmark קצרה בהתקנה הראשונה של מנוע GPU.
3. **מנוע לכל מודל** כבר קיים (`worker_engine`), וגם נפילה למנוע קודם. לשמור.
4. **Windows on ARM**: בנייה ל-ARM64 עבור מחשבי Snapdragon X, עם גרעיני KleidiAI ל-CPU. backend של Hexagon קיים ב-upstream (`ggml/src/ggml-hexagon`) למחקר.
5. **דרייברים**: אזהרה כשהדרייבר ישן מדי למנוע שנבחר, עם קישור לעדכון.

### 12.6 ניהול אחסון - P2, מאמץ S

1. תצוגת שימוש בדיסק לפי מודל ולפי תיקייה.
2. העברת מודל בין כוננים בלי לאבד מזהה, פרופיל והיסטוריה (המזהים כבר נפרדים מהנתיב).
3. ניקוי הורדות חלקיות.
4. המלצה להעביר מודל מוזרם לכונן המהיר ביותר.

### 12.7 presets ופרמטרים לכל מודל - P1, מאמץ M

1. ברירות מחדל של sampling (temperature, top_p, min_p, repeat penalty) ופרומפט מערכת לכל מודל. llama-server תומך בברירות מחדל ב-preset.
2. **מתג "כבד פרמטרים של הלקוח"**: כש-SmartiAI או Claude Code שולחים פרמטרים, הם גוברים. כשלא, ברירת המחדל של המודל חלה.
3. presets מוכנים מכרטיס המודל (למשל ערכים מומלצים של Qwen לחשיבה ובלי חשיבה).

---

## 13. ציר 8: אבטחה, פרטיות, הנדסה ושחרור גרסאות

### 13.1 אבטחה - P1, מאמץ L

**מודל איומים** (תמצית):

| איום | הגנה קיימת | הגנה נדרשת |
| --- | --- | --- |
| דף אינטרנט שקורא ל-API המקומי | בדיקת Host ו-Origin | Trusted Hosts לניהול חריגים, כמו ב-Jan 0.8.8 |
| תהליך מקומי זדוני שמשתמש ב-API | אין | מפתחות הרשאה אופציונליים גם מקומית, עם scopes |
| חשיפה ברשת | אין אפשרות להגיש ברשת | הגשה ברשת רק עם מפתח, TLS אופציונלי, rate limit |
| קובץ GGUF זדוני | ולידציה של הפריסה בהזרמה | fuzzing ל-loader ול-metadata (upstream מפעיל fuzzers, להריץ גם על הקוד של Spark Edge) |
| תבנית Jinja זדונית | מנוע Jinja של llama.cpp | בדיקות fuzz, הגבלת זמן ריצה לתבנית |
| שרת MCP זדוני | אין | אישורים, בידוד, הצגת מקור, אזהרה על פקודות שרצות בהרשאות המשתמש |
| הזרקת פרומפט דרך כלים | אין | סימון תוצאות כלים, אישור לפעולות הרסניות |
| חבילת מנוע מזויפת | SHA-256 מול GitHub Release | חתימת ed25519 על ה-manifest עם מפתח שלא נמצא ב-GitHub |
| DLL hijacking | WebView2Loader נטען מתיקיית התוכנה בלבד | `SetDefaultDllDirectories` לכל התהליך, בדיקה גם בתהליכי המנוע |
| XSS בממשק | DOMPurify | Content-Security-Policy (F22) |

**מפתחות הרשאה**:

1. סוגים: `inference` (יצירה בלבד), `models` (טעינה ופריקה), `tools` (כלים בצד שרת), `admin` (הגדרות).
2. שמירה כ-hash. הצגה פעם אחת ביצירה. ביטול בלחיצה.
3. אחסון המפתח המקומי של המחברים ב-DPAPI (`CryptProtectData`).

**הגשה ברשת המקומית**:

1. מתג "הגש ברשת" שמחייב מפתח, ומציג את הכתובת וקוד QR (לחיבור Spark Edge Android, ראו 14.7).
2. TLS עם תעודה שהמשתמש מספק או תעודה עצמית עם הצמדת טביעת אצבע.
3. חומת האש של Windows: כלל ייעודי שנוצר באישור המשתמש, לפרופיל Private בלבד.

### 13.2 פרטיות - מתמשך

1. ממשיכים בלי טלמטריה.
2. **לוח פרטיות**: מה נשמר מקומית (שיחות, לוגים, היסטוריית בקשות), איפה, וכמה זמן. מחיקה בלחיצה.
3. כל חיבור לרשת (בדיקת עדכונים, חיפוש HF, קטלוג) מופיע ברשימה עם מתג לכל אחד.

### 13.3 ארגון הקוד - P1, מאמץ L

**פירוק `sparkmoe.cpp`** (2779 שורות) למודולים, בלי שינוי התנהגות:

| מודול | אחריות | מקור |
| --- | --- | --- |
| `app-state.{h,cpp}` | מבנה המצב, נעילות | `app_state` |
| `config-store.{h,cpp}` | טעינה, שמירה, הגירה, ולידציה | `load_config`, `save_config_locked` |
| `profiles.{h,cpp}` | `model_profile`, JSON, ולידציה, כתיבת preset | `profile_json`, `write_profile`, `write_preset_locked` |
| `recommendations.{h,cpp}` | המלצות ומתכנן | `recommendation_json`, `model_recommendation`, `resolved_profile` |
| `hardware.{h,cpp}` | זיהוי חומרה | חדש |
| `supervisor.{h,cpp}` | מחזור חיים של Router | `start_router_locked`, `stop_router_locked` |
| `inference-gateway.{h,cpp}` | proxy, נעילות לכל מודל, שגיאות | lambda של `proxy`, `prepare_model` |
| `management-api.{h,cpp}` | נתיבי `/api/*` | `run_manager` |
| `logging.{h,cpp}` | לוג מובנה, רוטציה | `append_log`, `begin_log_session_locked` |
| `tray.{h,cpp}` | אייקון מגש | `notification_area` |
| `mcp-host.{h,cpp}` | MCP | חדש |

אותו עיקרון לממשק: לפרק את `routes/sparkmoe/+page.svelte` לרכיבים ולעמודים (11.2).

**כללים**: לשמור על כללי הסגנון של `AGENTS.md` (ASCII בקוד, הערות קצרות). לשמור על שינויים מינימליים בקבצי upstream, ולעדכן את מלאי ה-patch-ים בכל שינוי כזה.

### 13.4 בדיקות - P1, מאמץ L

| שכבה | מה | כלי |
| --- | --- | --- |
| יחידה (C++) | פרופילים, ולידציה, preset, שגיאות, נעילות | הרתמות הקיימות (`test-sparkmoe-connections.cpp`) או doctest |
| מנוע | שוויון logits, הזרמה, כשלי I/O | `test-moe-paging`, `test-moe-regression` (קיימים) |
| **חוזה API** | OpenAI, Anthropic, Ollama, LM Studio: מבנה תשובה, זרם, שגיאות, usage | pytest עם fixtures שהוקלטו מלקוחות אמיתיים |
| **סוכנים** | Claude Code, Codex, OpenClaw, SmartiAI: סבב כלי, עריכת קובץ, רב-סבב, דחיסה | סקריפטים שמריצים את הסוכן במצב לא אינטראקטיבי מול מודל קטן |
| **יציבות קידומת** | שתי בקשות עוקבות של כל מחבר זהות בבייטים בקידומת | בסגנון `prefix_stability.rs` |
| ממשק | זרימות עיקריות | Playwright (מוגדר) |
| RTL חזותי | צילומי מסך בעברית ובאנגלית, מצב כהה ובהיר | Playwright + השוואת תמונות |
| ביצועים | תאי 8.1 על T2 | runner מקומי |
| כאוס ו-soak | 6.7 | סקריפטים |
| מתקין | התקנה, שדרוג מכל גרסה, הסרה, בלי WebView2 | VM נקי |

### 13.5 CI ושחרור - P1, מאמץ L

1. `sparkmoe-ci.yml` ו-`sparkmoe-release.yml` קיימים. להוסיף: בדיקות חוזה, בדיקות ממשק, ובדיקת מלאי ה-patch-ים.
2. **runner מקומי** (המחשב של המפתח או מחשב ייעודי זול) לבדיקות ביצועים ובדיקות עם מודל אמיתי. GitHub runners לא מתאימים להזרמה של מודלים גדולים.
3. **ערוצי שחרור**: יציב, בטא, לילי.
4. **חתימת קוד**: Azure Trusted Signing (זול יחסית לתעודת EV), חתימה של כל קבצי ה-EXE וה-DLL ולא רק של המתקין.
5. **עדכון אוטומטי לאפליקציה**: שימוש חוזר בקוד האימות של `engine-packages.cpp` (קריאת GitHub Releases, SHA-256), הורדה ברקע, והתקנה ביציאה הבאה באישור המשתמש.
6. **SBOM** בפורמט CycloneDX לכל גרסה.
7. **CHANGELOG** אמיתי שנכתב בכל גרסה, בעברית ובאנגלית.
8. **ארכיון PDB** לכל גרסה (7.8).

### 13.6 תיעוד - P2, מאמץ M

1. אתר תיעוד למשתמשים (עברית ואנגלית): התחלה, מודלים, סוכנים, MCP, פתרון בעיות לפי קוד שגיאה.
2. מפרט OpenAPI ל-API של המנהל ולהרחבות של Spark Edge.
3. מדריכי חיבור לכל סוכן, עם צילומי מסך.

---

## 14. ציר 9: יכולות חדשות שלא ביקשת

אלה פריטים שיבדלו את Spark Edge. כל אחד הוא P2 או P3, ומתחיל אחרי שהבסיס (פרקים 6 עד 10) יציב.

### 14.1 מצב לילה: תור אצווה - P2, מאמץ L

**הרעיון**: בחומרה חלשה, משימה כבדה (סיכום 200 מסמכים, תרגום ספר, ניתוח מאגר קוד) יכולה לרוץ בלילה.

1. API תואם OpenAI Batch (`/v1/files`, `/v1/batches`) ותור בממשק.
2. תזמון: "הרץ כשהמחשב פנוי", "הרץ בין 01:00 ל-07:00", "רק כשמחובר לחשמל".
3. שמירה על סדר בקשות שמנצל את מטמון הפרומפטים (כל הבקשות עם אותו פרומפט מערכת ברצף).
4. התראה בסיום, ותוצאות כ-JSONL או בתיקייה.
5. **למה זה ייחודי**: אף מתחרה לא בנה חוויה כזו לחומרה צרכנית.

### 14.2 נתב מודלים - P2, מאמץ M

מודל וירטואלי (`spark/auto`) שבוחר מודל לפי הבקשה: מודל קטן לכותרות, השלמה וסיווג, ומודל גדול לחשיבה וקוד. המדיניות ניתנת לעריכה. אופציה לגיבוי בענן עם מפתח של המשתמש בלבד, כבוי כברירת מחדל, עם סימון ברור בכל בקשה שיצאה החוצה.

### 14.3 RAG מקומי: "שאל את התיקיות שלך" - P2, מאמץ L

1. אינדוקס תיקיות (PDF, DOCX, Markdown, קוד) עם מודל embeddings קטן ו-reranker (upstream תומך ב-`/v1/embeddings` וב-`/v1/rerank`).
2. חיתוך שמבין עברית (גבולות משפטים, ניקוד, RTL ב-PDF).
3. ציטוטים עם קישור למקום במסמך.
4. מסד נתונים מקומי (SQLite עם הרחבת וקטורים).
5. זמין גם כשרת MCP פנימי, כך שגם סוכנים חיצוניים יכולים להשתמש בו.

### 14.4 מצב קול - P2, מאמץ L

1. דיבור לטקסט בזמן אמת (upstream `/v1/realtime` ו-`/v1/audio/transcriptions`), כולל מודלי ASR לעברית.
2. הקראה (upstream `/tts` ו-`/v1/audio/speech`), עם בחירת קול.
3. מצב שיחה קולית: לחץ ודבר, או זיהוי סוף דיבור.

### 14.5 יצירת תמונות - P3, מאמץ L

stable-diffusion.cpp כמנוע אופציונלי (כמו ב-KoboldCpp וב-Lemonade), עם API תואם OpenAI Images. מתאים במיוחד למחשבים עם GPU.

### 14.6 LoRA - P3, מאמץ M עד XL

1. החלת adapters בזמן ריצה (upstream `/lora-adapters`), לכל שיחה.
2. בהמשך: אימון LoRA קטן על מסמכים של המשתמש (הדוגמה `finetune` של llama.cpp). משימת לילה מושלמת (14.1).

### 14.7 הרצה מבוזרת ו-Spark Link - P3, מאמץ XL

1. **Spark Link**: Spark Edge Android מתחבר ל-Spark Edge Windows ברשת המקומית ומשתמש במודל הגדול שרץ על המחשב. מקבילה ל-LM Link. מבוסס על הגשה ברשת עם מפתח (13.1) וקוד QR.
2. **איחוד מחשבים**: llama.cpp RPC (`ggml/src/ggml-rpc`) לפיצול מודל בין שני מחשבים בבית. מחקר, כי לא ברור איך זה משתלב עם הזרמה מקומית.

### 14.8 מרכז הערכה - P2, מאמץ L

"איזה מודל וכימות הכי טובים בשבילי?":

1. חבילות קטנות שרצות מקומית: קריאת כלים, קוד (משימות קטנות עם בדיקות), עברית (הבנה, סיכום, תרגום), חשיבה.
2. מדידת מהירות ואיכות על החומרה של המשתמש.
3. טבלת השוואה והמלצה. אפשרות להריץ בלילה (14.1).

### 14.9 עברית ברמה עולמית - P2, מאמץ M

1. מדד יעילות טוקנים בעברית לכל מודל (12.3), והמלצה על מודלים יעילים בעברית.
2. בדיקות RTL אוטומטיות בכל גרסה (13.4).
3. מודלי קול לעברית (14.4).
4. ייצוא מסמכים עם RTL נכון (11.5).
5. תבניות פרומפט מותאמות לעברית בקטלוג.

### 14.10 כיול אוטומטי בזמן פנוי - P3, מאמץ L

כשהמחשב פנוי ומחובר לחשמל, Spark Edge מריץ A/B קצרים (threads, ubatch, I/O workers, buffered מול direct, overlap) על המודלים שבשימוש, ושומר את ההגדרות הטובות ביותר. כל שינוי מוצג למשתמש עם הנתונים, ואפשר לבטל.

### 14.11 SDK ותוספים - P3, מאמץ XL

1. SDK קטן ל-Python ו-JavaScript מעל ה-API.
2. מערכת תוספים בסגנון LM Studio (כלים, מעבדים מקדימים, מחוללים), שרצה ב-sandbox. רק אחרי שמארח ה-MCP יציב, כי MCP כבר מכסה את רוב הצרכים.

### 14.12 דיווח אנרגיה - P3, מאמץ S

הערכת טוקנים לכל Wh על מחשב נייד, לפי קצב פריקת הסוללה בזמן יצירה. רק הערכה, עם הסבר.

## 15. מפת דרכים וגרסאות

### 15.1 תמונת מצב

```mermaid
gantt
    title מפת דרכים Spark Edge (הערכה למפתח יחיד עם סוכני קוד)
    dateFormat  YYYY-MM-DD
    axisFormat  %m/%y
    section 0.6 אמינות וסוכנים
    תיקוני P0 ב-proxy ובשגיאות        :a1, 2026-12-01, 14d
    פרופיל סוכנים ומטמון פרומפטים     :a2, after a1, 10d
    מחבר Claude Code ומודל עזר        :a3, 2026-12-08, 10d
    Supervisor ולוגים מובנים          :a4, after a1, 14d
    section 0.7 מערכת אקולוגית
    מעקב בקשות ו-Mission Control      :b1, 2027-01-05, 21d
    מארח MCP                          :b2, 2027-01-12, 35d
    Launch Hub ומחברים                :b3, 2027-01-26, 28d
    אמולציות Ollama ו-LM Studio       :b4, 2027-02-09, 21d
    section 0.8 מהירות
    נתיב חם IO1-IO5                   :c1, 2027-03-01, 35d
    KV על SSD וניתוב לפי סשן          :c2, 2027-03-01, 28d
    מתכנן VRAM/RAM/SSD                :c3, 2027-03-22, 35d
    MoE רב-מעברי (prototype)          :c4, 2027-04-05, 42d
    section 1.0 הטוב בעולם
    UX חדש ואשף התחלה                 :d1, 2027-05-01, 49d
    קטלוג, חתימה ועדכון אוטומטי       :d2, 2027-05-15, 35d
    נגישות, ARM ותור אצווה            :d3, 2027-06-15, 45d
```

התאריכים הם הערכה בלבד. הם מניחים מפתח אחד שעובד עם סוכני קוד, ותלויים בתוצאות המדידה.

**קצב בפועל** (עדכון 2026-12-07): עם סוכן קוד, כתיבת הקוד של גל לוקחת שעות, לא שבועות. מה שמגביל את הקצב הוא הסקירה של המפתח, בדיקות עם מודל אמיתי במחשב של 16GB (מודל גדול אחד בכל פעם), ובדיקות עם סוכנים אמיתיים. לכן העבודה מתחלקת לגלים ולא לשבועות, והתאריכים בתרשים הם גבול עליון. הקצב בפועל מתועד ב-[UPGRADE_PROGRESS.md](UPGRADE_PROGRESS.md).

### 15.2 גרסה 0.6 "אמינות וסוכנים"

**מטרה**: Claude Code, Codex ו-SmartiAI עובדים בצורה אמינה מול מודל מוזרם.

**סדר העבודה בגלים**. גל הוא קבוצת פריטים שנוגעים באותו אזור קוד ונבדקים יחד, עם branch אחד. גל 0 נוסף כי Q-02 ו-Q-03 הם P0 ותנאי היציאה דורשים אותם, אבל הם לא הופיעו בטבלת השבועות המקורית. P-01 נכנס לגל 2 כי A-02 תלוי בו.

| גל | נושא | מזהים ב-Backlog | בדיקות יעד שהגל אמור להעביר |
| --- | --- | --- | --- |
| 0 | רשת ביטחון: בדיקות חוזה ל-API של המנהל, בסיס לחבילת הסוכנים | Q-02, בסיס Q-03 | הושלם ב-2026-12-07 |
| 1 | נעילות לכל מודל ב-proxy, קודי HTTP נכונים, מעטפות Anthropic, timeout לבקשות לא-זורמות | R-01, E-01, E-02, A-05 | 5 של E-02, 1 של R-01. עוברות מ-2026-12-07 |
| 2 | ברירת מחדל אחת לצ'אט ולסוכנים (הקשר מאוזן לפי מדידה, context shift כבוי, KV f16), מדידה בסיסית, `cache-ram` גדול בשיתוף דינמי, `--cache-reuse` ו-checkpoints, EcoQoS | A-01, P-01 (בסיסי), A-02, A-03, P-03 | 1 של A-02 |
| 3 | מחבר Claude Code מתוקן, מודל עזר לבקשות רקע, התקדמות טעינה | A-10, A-04, A-06 | 1 של A-10 |
| 3.1 | שכבת דיסק למטמון הפרומפטים ולנקודות השמירה: RAM לחם, SSD לקר, כתיבה מצטברת ובעדיפות נמוכה, שמירה בין הפעלות, ניתוב לפי סשן | A-07, A-08 | לתכנן בתחילת הגל |
| 4 | Supervisor בסיסי (זיהוי קריסה, הפעלה מחדש, שחזור מודל), כיבוי מסודר | R-02, R-03 | |
| 5 | לוג מובנה, request-id, קטלוג שגיאות ראשון | E-03, E-04 | |
| שער | חבילת הסוכנים המלאה ותנאי היציאה | Q-03 | |

**תנאי יציאה**:

1. 20 סבבים רצופים של Claude Code על מודל MoE של 35B מוזרם ב-T2 (Qwen4-35B-A3B או Qwen3.6-35B-A3B) בלי שגיאה.
2. בקשה שנייה עם אותו פרומפט מערכת פוגעת במטמון בלפחות 90% מהטוקנים, **גם כשבקשת רקע עם פרומפט אחר נשלחה ביניהן**.
3. הריגה של `llama-server.exe` מתאוששת לבד תוך 10 שניות.
4. כל השגיאות בחבילת בדיקות החוזה מחזירות קוד ומבנה נכונים.
5. ב-`tools/sparkmoe/tests` לא נשארה בדיקת `xfail` שמסומנת בפריט של 0.6, ו-`agent_suite.py` עובר את כל הבדיקות מול מודל הייחוס בשני הפרוטוקולים.

### 15.3 גרסה 0.7 "מערכת אקולוגית" (כחודשיים)

**מטרה**: Spark Edge מתחבר לכל דבר.

- מעקב בקשות מלא, מסך Requests, Mission Control, ניתוח Prefix Diff.
- מארח MCP במנהל: `mcp.json`, יבוא, stdio, HTTP, OAuth, אישורים, קיצוץ.
- Launch Hub עם OpenClaw, SmartiAI, Codex App, Cline ו-VS Code, ובדיקת "מוכן לסוכנים".
- אמולציות Ollama ו-LM Studio REST, ו-`/v1/responses/compact`.
- guardrails לפני טעינה, שומר זיכרון, Doctor וחבילת תמיכה, dumps.

**תנאי יציאה**: בדיקות החוזה של SmartiAI, OpenClaw, Codex, Open WebUI (דרך אמולציית Ollama) ו-Claude Code עוברות. שרתי MCP מ-`mcp.json` של LM Studio במחשב הזה עולים בלי Node מותקן.

### 15.4 גרסה 0.8 "מהירות" (2 עד 3 חודשים)

**מטרה**: היתרון של ההזרמה הופך למהירות מורגשת.

- תשתית מדידה מלאה ולוח תוצאות.
- נתיב חם IO1 עד IO5, הפרדת threads, בחירת ליבות P.
- KV פרסיסטנטי על ה-SSD וניתוב לפי סשן.
- מתכנן VRAM, RAM ו-SSD עם `--fit` ו-`--n-cpu-moe`.
- prototype של MoE רב-מעברי ל-prefill, עם החלטה לפי מדידה.
- MTP אדפטיבי.

**תנאי יציאה**: שיפור מדוד וחוזר (לפחות 5 חזרות, חציון) ב-TTFT וב-decode על T2 ועל T3 מול 0.7, עם שוויון logits בכל המצבים.

### 15.5 גרסה 1.0 "הטוב בעולם" (6 עד 9 חודשים מהיום)

- UX חדש: מערכת עיצוב, ארכיטקטורת מידע, אשף התחלה, כרטיס מנוע, split view, פרויקטים.
- קטלוג מוצג עם התאמה לחומרה, אימות SHA-256.
- חתימת קוד, עדכון אוטומטי, SBOM, ערוצי שחרור.
- נגישות WCAG 2.2 AA, לוקליזציה פתוחה.
- בנייה ל-Windows on ARM.
- תור אצווה (מצב לילה).

**תנאי יציאה**: כל מדדי 5.3 ושערי האיכות בפרק 16 מתקיימים.

### 15.6 אחרי 1.0

RAG מקומי, קול, מרכז הערכה, נתב מודלים, Spark Link, LoRA, יצירת תמונות, כיול אוטומטי, SDK ותוספים.

---

## 16. מדדי הצלחה ושערי איכות

### 16.1 שערים לכל גרסה

| שער | דרישה | כלי |
| --- | --- | --- |
| Build | AVX2 וכללי, Release, בלי אזהרות חדשות | `build-windows.ps1` |
| בדיקות יחידה ומנוע | 100% עוברות, כולל שוויון logits | ctest, `test-moe-regression` |
| חוזה API | 100% עוברות לכל פרוטוקול | pytest |
| סוכנים | חבילת הסוכנים עוברת ב-95% ומעלה עם מודל הייחוס | סקריפטי סוכנים |
| יציבות קידומת | 100% לכל מחבר | בדיקות prefix |
| ביצועים | אין רגרסיה מעל 5% בתאי T2 | לוח תוצאות |
| Soak | 12 שעות בלי דליפה (private bytes יציב בתוך 5%) ובלי קריסה | סקריפט soak |
| כאוס | כל תרחישי 6.7 מתאוששים | סקריפטי כאוס |
| מתקין | התקנה נקייה, שדרוג מ-0.4 ו-0.5, הסרה, בלי WebView2 | VM |
| RTL | צילומי מסך בלי הבדל לא מאושר | Playwright |
| אבטחה | בלי ממצאים חדשים ברמה גבוהה. npm audit נקי מבעיות קריטיות | סריקות |
| תיעוד | CHANGELOG, הערות שחרור עם קבצי תוצאות | ידני |

### 16.2 מדדי מוצר (נמדדים מקומית בלבד, בלי טלמטריה)

| מדד | איך נמדד בלי טלמטריה |
| --- | --- |
| זמן עד צ'אט ראשון | בדיקה ידנית על VM נקי בכל גרסה |
| הצלחת סבב סוכן | חבילת הסוכנים |
| TTFT חוזר | תא "שיחת סוכן" ב-8.1 |
| סשנים ללא קריסה | מונה מקומי במסך "אודות" (המשתמש יכול לשתף ידנית) |
| ניצול SSD | מוני ההזרמה מול `sparkmoe-iobench` |
| אחוז פגיעה במטמון פרומפטים | היסטוריית בקשות |

---

## 17. סיכונים והחלטות פתוחות

### 17.1 סיכונים

| סיכון | סבירות | השפעה | צמצום |
| --- | --- | --- | --- |
| **היקף מול מפתח יחיד** | גבוהה | גבוהה | לעבוד לפי הסדר של פרק 15. לא להתחיל ציר חדש לפני שתנאי היציאה של הגרסה הקודמת מתקיימים. להאציל משימות מבודדות לסוכנים עם המסמך הזה כבסיס |
| סחיפה מ-upstream | גבוהה | בינונית | מלאי patch-ים, עדכון כל שבועיים, שינויים מינימליים בקבצי upstream, העדפה לשימוש ביכולות קיימות של upstream |
| שינויים ב-Claude Code (שמות משתנים, התנהגות) | גבוהה | בינונית | בדיקת גרסה מותקנת, בדיקות סוכנים בכל גרסה, מעקב אחרי `ollama/cmd/launch/claude.go` כמקור עדכני |
| שינויים במפרט MCP | בינונית | בינונית | שימוש ב-SDK הרשמי בממשק, בדיקות תאימות |
| MoE רב-מעברי לא נותן שיפור | בינונית | בינונית | prototype ומדידה לפני השקעה מלאה |
| מקביליות עם הזרמה פוגעת בשוויון | בינונית | גבוהה | שלבים, מבחני שוויון, מודל עזר כפתרון ביניים |
| חשיפת אבטחה (MCP, הגשה ברשת, כלים) | בינונית | גבוהה | כבוי כברירת מחדל, מפתחות, אישורים, בידוד |
| שונות חומרה (דרייברים, iGPU) | גבוהה | בינונית | Doctor, נפילה ל-CPU, אימות לכל backend לפני פרסום |
| עומס תמיכה אחרי פרסום רחב | בינונית | בינונית | קודי שגיאה עם הסבר, Doctor, חבילת תמיכה, תיעוד לפי קוד |

### 17.2 החלטות שדורשות את המפתח

1. **רישיון** (F23): PolyForm Noncommercial מונע שימוש מסחרי ומקשה על תרומות. אפשרויות: להשאיר; מודל כפול (רישיון מסחרי בתשלום); או רישיון פתוח לחלקים (למשל Apache 2.0 למנהל ולממשק, ולהשאיר את המנוע). ההחלטה משפיעה על האפשרות להיות "הטוב בעולם" במובן של אימוץ.
2. **גודל המתקין מול runtimes מצורפים**: לצרף bun ו-uv, או להוריד לפי דרישה (המלצה: לפי דרישה).
3. **סוכן מובנה**: האם לבנות סוכן קוד בתוך Spark Edge (כמו Jan ו-KoboldCpp), או להתמקד בלהיות המנוע הטוב ביותר לסוכנים חיצוניים ול-SmartiAI. **המלצה**: להתמקד במנוע ובחיבורים. SmartiAI הוא הסוכן של המערכת.
4. **גיבוי בענן בנתב המודלים**: לאפשר או לא. **המלצה**: לאפשר רק עם מפתח של המשתמש, כבוי כברירת מחדל, עם סימון בכל בקשה.
5. **macOS**: מחוץ לתחום עד 1.0. Linux נשאר build בלי ממשק נייטיב.
6. **שם קבצים**: `SparkMoE.exe` ותיקיית `%LOCALAPPDATA%\SparkMoE` נשמרו לתאימות. להחליט אם ומתי לעבור לשם Spark Edge, עם הגירה.

---

## 18. Backlog מלא

מקרא תחומים: **R** אמינות, **E** שגיאות ותצפיתיות, **P** ביצועים, **A** API וסוכנים, **M** MCP, **U** UX, **L** ספרייה וחומרה, **S** אבטחה, **Q** הנדסה ושחרור, **N** יכולות חדשות.

| מזהה | משימה | פרק | עדיפות | מאמץ | תלוי ב |
| --- | --- | --- | --- | --- | --- |
| R-01 | נעילות לכל מודל ב-proxy, בלי נעילה בזמן העברת התשובה | 6.2 | P0 | M | |
| R-02 | Supervisor: זיהוי קריסה, backoff, שחזור מודלים, Safe mode | 6.1 | P0 | L | |
| R-03 | כיבוי מסודר וניקוז | 6.3 | P0 | S | R-02 |
| R-04 | שומר זיכרון ותגובה מדורגת | 6.4 | P0 | M | |
| R-05 | guardrail לפני טעינה עם "טען בכל זאת" | 6.4 | P1 | M | L-04 |
| R-06 | `last_known_good` לכל מודל | 6.1 | P1 | S | R-02 |
| R-07 | אירועי Windows: שינה, סוללה, כונן מנותק, כיבוי | 6.5 | P1 | M | R-02 |
| R-08 | ולידציית סכמה וגיבויים מתגלגלים לתצורה | 6.6 | P1 | S | |
| R-09 | בדיקות כאוס | 6.7 | P1 | M | R-02 |
| R-10 | Soak של 12 שעות עם תעבורה מוקלטת | 6.7 | P1 | M | E-06 |
| R-11 | טעינה משותפת (shared future) לבקשות שממתינות לאותו מודל. קיים ב-Router של upstream (תור ב-`server-models-sched.cpp`), ומגל 1 המנהל מסתמך עליו | 6.2 | P1 | S | R-01 |
| R-12 | `--models-memory-margin` ו-`--sleep-idle-seconds` | 6.4 | P1 | S | |
| E-01 | טקסונומיית שגיאות וקובץ `errors.json` | 7.1 | P0 | M | |
| E-02 | קודי HTTP ומעטפות לכל פרוטוקול, כולל אירועי שגיאה בזרם | 7.2 | P0 | M | E-01 |
| E-03 | לוג מובנה JSONL, רמות, רוטציה, כתיבה לא חוסמת | 7.3 | P0 | M | |
| E-04 | request-id מקצה לקצה | 7.4 | P0 | S | E-03 |
| E-05 | ציר זמן לכל בקשה (`spark_timings`) והפרשי מוני הזרמה | 7.4 | P0 | L | E-04 |
| E-06 | היסטוריית בקשות ומסך Requests, הקלטה וניגון | 7.4 | P1 | M | E-05 |
| E-07 | ניתוח Prefix Diff | 7.5 | P1 | M | E-05 |
| E-08 | מדדי Prometheus למנהל ו-Mission Control | 7.6 | P1 | M | E-05 |
| E-09 | חבילת תמיכה עם מסך סקירה | 7.7 | P1 | M | L-04 |
| E-10 | Doctor (CLI ומסך) | 7.7 | P1 | M | L-04 |
| E-11 | Dumps במנהל וב-WER לתהליכי המנוע, ארכיון PDB | 7.8 | P1 | S | |
| E-12 | ייצוא OTLP אופציונלי | 7.6 | P3 | M | E-05 |
| P-01 | תשתית מדידה: שכבות T1 עד T4, תאים, provenance, SparkBench | 8.1 | P0 | M | |
| P-02 | הפרדת `generation_threads` ו-`prompt_threads` | 8.2 | P1 | S | |
| P-03 | ביטול EcoQoS לתהליכי המנוע | 8.2 | P0 | S | |
| P-04 | בחירת ליבות P עם `--cpu-mask` | 8.2 | P1 | S | L-04 |
| P-05 | כיול batch ו-ubatch בלחיצה | 8.2 | P1 | M | P-01 |
| P-06 | IO1: אירועים ומאגרי bounce לכל worker | 8.3 | P1 | S | P-01 |
| P-07 | IO2: מאגר בקשות I/O ואיחוד רכיבי מומחה | 8.3 | P1 | M | P-06 |
| P-08 | IO3: LRU גלובלי בזמן קבוע | 8.3 | P1 | M | P-01 |
| P-09 | IO4: שמירת דפים מוקצים | 8.3 | P1 | M | P-08 |
| P-10 | resolve בלי הקצאות | 8.3 | P1 | S | P-01 |
| P-11 | IO5: איחוד קריאות לפי היסט | 8.3 | P1 | M | P-07 |
| P-12 | IOCP מאחורי דגל | 8.3 | P2 | L | P-07 |
| P-13 | MoE רב-מעברי ל-prefill (prototype ומדידה) | 8.4 | P1 | XL | P-01, P-11 |
| P-14 | Sweep מלא לפרומפטים ארוכים | 8.4 | P2 | L | P-13 |
| P-15 | טלמטריית ניתוב ומומחים חמים נלמדים | 8.5 | P2 | M | P-01 |
| P-16 | התחלה חמה | 8.5 | P2 | S | P-15 |
| P-17 | מתכנן VRAM/RAM/SSD | 8.6 | P1 | L | L-04 |
| P-18 | אימות הזרמה עם offload לכל backend | 8.6 | P1 | L | P-17 |
| P-19 | ניסוי Iris Xe (Vulkan/OpenVINO) | 8.6 | P2 | M | P-17 |
| P-20 | MTP אדפטיבי לפי זמן שנחסך | 8.7 | P2 | M | E-05 |
| P-21 | Prompt lookup לעריכת קוד (אחרי תיקון upstream) | 8.7 | P2 | M | |
| P-22 | זיווג draft אוטומטי | 8.7 | P2 | S | |
| P-23 | PP1: backport QSA ל-Qwen3.8 | 8.8 | P1 | S | |
| P-24 | K1: גרעין AVX2 IQ עם readiness | 8.8 | P2 | L | P-01 |
| P-25 | עדכון upstream כל שבועיים עם שער ביצועים | 8.9 | P1 | S | P-01 |
| P-26 | מסלול Turbo מסומן | 8.10 | P3 | L | N-08 |
| P-27 | DirectStorage לנתיב GPU (מחקר) | 8.6 | P3 | XL | P-18 |
| A-01 | פרופיל סוכנים וחישוב הקשר מתוקן (שכבות attention בלבד) | 9.1 | P0 | M | |
| A-02 | `cache-ram` בתקציב משותף עם מטמון המומחים | 9.3 | P0 | M | P-01 |
| A-03 | `--cache-reuse` ו-checkpoints מותאמים | 9.3 | P0 | S | |
| A-04 | מודל עזר לבקשות רקע וניתוב עדיפויות | 9.4 | P0 | M | R-01 |
| A-05 | timeout לפי סוג בקשה ו-keepalive לבקשות לא-זורמות | 9.5 | P0 | S | |
| A-06 | התקדמות טעינה כ-SSE ובתוך הזרם | 9.6 | P1 | M | |
| A-07 | ניתוב לפי סשן לאותו slot | 9.3 | P1 | M | A-02 |
| A-08 | KV פרסיסטנטי על ה-SSD (`--slot-save-path`) | 9.3 | P1 | L | A-07 |
| A-09 | usage של מטמון: להוסיף `cache_creation_input_tokens` (השאר כבר קיים ב-upstream) | 9.3 | P1 | S | |
| A-10 | תיקון מחבר Claude Code (נספח ג'), אחרי מדידת יציבות קידומת מול Claude Code אמיתי | 9.9 | P0 | S | A-01 |
| A-11 | Anthropic מלא: `count_tokens`, thinking, tool_use streaming, כותרות | 9.7 | P1 | M | E-02 |
| A-12 | `/v1/responses/compact` ל-Codex | 9.7 | P1 | M | |
| A-13 | אמולציית Ollama API | 9.7 | P1 | L | |
| A-14 | אמולציית LM Studio REST | 9.7 | P1 | L | |
| A-15 | חבילת בדיקות קריאת כלים לכל משפחת מודלים | 9.8 | P1 | M | |
| A-16 | מיפוי חשיבה בין פרוטוקולים | 9.8 | P1 | S | |
| A-17 | מחבר OpenClaw | 9.9 | P1 | M | A-12 |
| A-18 | מחברי Codex App, Cline, VS Code, Claude Desktop | 9.9 | P2 | M | A-13 |
| A-19 | בדיקת "מוכן לסוכנים" ותג בספרייה | 9.9 | P1 | M | A-15 |
| A-20 | SmartiAI: אימות F19, `capabilities`, `return_progress` בצ'אט | 9.10 | P1 | M | |
| A-21 | מקביליות עם הזרמה, שלב ב' | 9.4 | P1 | L | A-04 |
| A-22 | מקביליות עם הזרמה, שלב ג' | 9.4 | P2 | XL | A-21 |
| A-23 | `endpoint.json`, CLI `spark`, שירות רקע, `spark-edge://` | 9.11 | P2 | M | |
| M-01 | מארח MCP במנהל (stdio ו-HTTP) | 10.2 | P1 | L | |
| M-02 | `mcp.json`, יבוא מ-Claude Desktop, Cursor, LM Studio, VS Code, Jan | 10.3 | P1 | M | M-01 |
| M-03 | סודות ב-Credential Manager | 10.3 | P1 | S | M-01 |
| M-04 | bun ו-uv לפי דרישה עם אימות hash | 10.4 | P1 | M | M-01 |
| M-05 | OAuth 2.1 עם PKCE | 10.5 | P1 | M | M-01 |
| M-06 | progress, cancellation, תוכן תמונה | 10.5 | P1 | M | M-01 |
| M-07 | resources, prompts, roots, logging | 10.5 | P2 | M | M-01 |
| M-08 | sampling למודל המקומי ו-elicitation | 10.5 | P2 | M | M-01 |
| M-09 | טעינה לפי דרישה, חיפוש כלים, בחירה סמנטית | 10.6 | P1 | M | M-01 |
| M-10 | מצבי אישור, דפוסי דילוג, יומן ביקורת | 10.7 | P1 | M | M-01 |
| M-11 | קיצוץ פלט כלים | 10.7 | P1 | S | M-01 |
| M-12 | בידוד תיקיית עבודה וקישורים סימבוליים | 10.7 | P1 | S | |
| M-13 | כלים בצד שרת ללקוחות API | 10.8 | P2 | M | M-01, S-02 |
| M-14 | Spark Edge כשרת MCP | 10.9 | P2 | S | |
| M-15 | קטלוג MCP Registry | 10.10 | P2 | M | M-02 |
| M-16 | כלים מובנים: חיפוש, fetch, הרצת קוד | 10.11 | P2 | M | M-01 |
| U-01 | מערכת עיצוב, RTL-first, Mica | 11.1 | P1 | M | |
| U-02 | ארכיטקטורת מידע חדשה ופירוק עמוד Spark Edge | 11.2 | P1 | L | U-01 |
| U-03 | רמות מורכבות | 11.2 | P1 | S | U-02 |
| U-04 | אשף התחלה | 11.3 | P1 | M | L-04, L-02 |
| U-05 | חוויית טעינה עם הערכה ושלבים | 11.4 | P1 | S | A-06 |
| U-06 | כרטיס מנוע לכל הודעה | 11.5 | P1 | S | E-05 |
| U-07 | `dir="auto"` ו-`<bdi>` בכל ההודעות | 11.5 | P1 | S | |
| U-08 | Split view | 11.5 | P2 | M | |
| U-09 | ענפי שיחה ופרויקטים | 11.5 | P2 | L | |
| U-10 | ייצוא MD, PDF, DOCX עם RTL | 11.5 | P2 | M | |
| U-11 | העברת שיחות בין דפדפן ל-WebView2 | 11.5 | P1 | S | |
| U-12 | נגישות WCAG 2.2 AA | 11.6 | P1 | M | U-01 |
| U-13 | `en.json` ו-ICU | 11.7 | P2 | M | |
| U-14 | toast, taskbar, jump list | 11.8 | P2 | S | |
| U-15 | Quick Ask עם מקש קיצור גלובלי | 11.8 | P2 | M | |
| U-16 | שיוך `.gguf`, תפריט Explorer, פרוטוקול | 11.8 | P2 | S | |
| L-01 | כמה תיקיות מודלים ושימוש משותף עם LM Studio, Ollama, Jan | 12.1 | P1 | M | |
| L-02 | קטלוג מוצג חתום עם תגי התאמה | 12.2 | P1 | L | L-04 |
| L-03 | SHA-256, mmproj ו-MTP אוטומטיים, תור הורדות | 12.2 | P1 | M | |
| L-04 | מודול זיהוי חומרה | 12.4 | P1 | M | |
| L-05 | מפקח GGUF ועורך תבנית | 12.3 | P2 | M | |
| L-06 | מדד טוקנים לעברית | 12.3 | P2 | S | L-05 |
| L-07 | בחירת מנוע אוטומטית | 12.5 | P1 | M | L-04 |
| L-08 | בנייה ל-Windows on ARM | 12.5 | P2 | L | |
| L-09 | ניהול אחסון והעברת מודלים | 12.6 | P2 | S | |
| L-10 | presets ופרמטרים לכל מודל | 12.7 | P1 | M | |
| S-01 | Trusted Hosts | 13.1 | P1 | S | |
| S-02 | מפתחות הרשאה עם scopes ו-DPAPI | 13.1 | P1 | M | |
| S-03 | הגשה ברשת עם מפתח, TLS וכלל חומת אש | 13.1 | P2 | M | S-02 |
| S-04 | CSP לממשק | 13.1 | P1 | S | |
| S-05 | חתימת ed25519 ל-manifest של מנועים ושל הקטלוג | 13.1 | P1 | M | |
| S-06 | fuzzing ל-GGUF ולתבניות | 13.1 | P2 | M | |
| S-07 | `SetDefaultDllDirectories` בכל התהליכים | 13.1 | P1 | S | |
| S-08 | לוח פרטיות | 13.2 | P2 | S | |
| Q-01 | פירוק `sparkmoe.cpp` למודולים | 13.3 | P1 | L | |
| Q-02 | בדיקות חוזה API (`tools/sparkmoe/tests`). הבסיס בוצע בגל 0. כל גל מוסיף בדיקות לנתיבים שהוא משנה | 13.4 | P0 | M | |
| Q-03 | חבילת סוכנים ויציבות קידומת (`agent_suite.py`). הבסיס בוצע בגל 0. חסרים: עריכת קובץ, הרצת סוכן אמיתי, יציבות קידומת לכל מחבר | 13.4 | P0 | M | |
| Q-04 | בדיקות ממשק ו-RTL חזותי | 13.4 | P1 | M | |
| Q-05 | runner מקומי לביצועים ומודל אמיתי | 13.5 | P1 | S | P-01 |
| Q-06 | חתימת קוד | 13.5 | P1 | S | |
| Q-07 | עדכון אוטומטי לאפליקציה | 13.5 | P1 | M | S-05 |
| Q-08 | ערוצי שחרור, SBOM, CHANGELOG | 13.5 | P1 | S | |
| Q-09 | אתר תיעוד ו-OpenAPI | 13.6 | P2 | M | E-01 |
| N-01 | תור אצווה (מצב לילה) | 14.1 | P2 | L | A-02 |
| N-02 | נתב מודלים | 14.2 | P2 | M | A-04 |
| N-03 | RAG מקומי | 14.3 | P2 | L | |
| N-04 | מצב קול | 14.4 | P2 | L | |
| N-05 | יצירת תמונות | 14.5 | P3 | L | |
| N-06 | LoRA בזמן ריצה ואימון | 14.6 | P3 | M | |
| N-07 | Spark Link ו-RPC | 14.7 | P3 | XL | S-03 |
| N-08 | מרכז הערכה | 14.8 | P2 | L | P-01 |
| N-09 | עברית ברמה עולמית (מקבץ) | 14.9 | P2 | M | L-06 |
| N-10 | כיול אוטומטי בזמן פנוי | 14.10 | P3 | L | P-05 |
| N-11 | SDK ותוספים | 14.11 | P3 | XL | M-01 |
| N-12 | דיווח אנרגיה | 14.12 | P3 | S | |

---

## 19. נספחים

### נספח א': טבלת ממצאים מלאה

| מזהה | חומרה | תחום | מיקום | תקציר | פריט מימוש |
| --- | --- | --- | --- | --- | --- |
| F1 | קריטי | אמינות | `sparkmoe.cpp:2605` | נעילה גלובלית לאורך בקשות לא-זורמות וטעינות | R-01, R-11 |
| F2 | קריטי | סוכנים | `http-facade.cpp:43` | timeout של 600 שניות בבקשות לא-זורמות | A-05 |
| F3 | קריטי | ביצועים | `sparkmoe.cpp:105` | `cache-ram = 0` | A-02 |
| F4 | קריטי | סוכנים | `sparkmoe.cpp:108` | context shift פעיל | A-01 |
| F5 | קריטי | סוכנים | `sparkmoe.cpp:100`, `:888` | הקשר 8192 | A-01 |
| F6 | קריטי | שגיאות | `sparkmoe.cpp:2647` | כל השגיאות 400 במבנה OpenAI | E-01, E-02 |
| F7 | קריטי | סוכנים | `connections.cpp:347`, `:439` | מחבר Claude Code: התנגשות אימות, מטמון נשבר, בלי חלון הקשר | A-10 |
| F8 | גבוה | ביצועים | `sparkmoe.cpp:84`, `:579`, `:818` | GPU כבוי, המלצות בלי GPU | P-17, L-04 |
| F9 | גבוה | אמינות | `sparkmoe.cpp:1225` | עצירה בכוח, בלי התאוששות | R-02, R-03 |
| F10 | גבוה | סוכנים | `sparkmoe.cpp:520` | slot יחיד בהזרמה | A-04, A-21 |
| F11 | גבוה | אבטחה | `sparkmoe.cpp:2174`, `:1014` | מפתח קבוע שלא נבדק, אין הגשה ברשת | S-02, S-03 |
| F12 | גבוה | סוכנים | `sparkmoe.cpp:2185` | המתנה של 120 שניות לטעינה | A-06 |
| F13 | בינוני | ביצועים | `sparkmoe.cpp:618` | threads ו-threads-batch זהים | P-02 |
| F14 | בינוני | ביצועים | `src/moe-paging/*` | פריטי הנתיב החם פתוחים | P-06 עד P-11 |
| F15 | גבוה | MCP | `mcp.service.ts`, `server-mcp.cpp` | אין stdio מהממשק | M-01 |
| F16 | בינוני | ספרייה | `downloads.cpp:264` | חיפוש בסיסי, בלי SHA-256 | L-02, L-03 |
| F17 | גבוה | תצפיתיות | `append_log` | לוג טקסט בלי מבנה | E-03 |
| F18 | בינוני | תמיכה | `sparkmoe.cpp:2568` | אבחון מינימלי | E-09 |
| F19 | בינוני | SmartiAI | `local_streaming.py:12` | זיהוי `/props` דרך המנהל (לאמת) | A-20 |
| F20 | בינוני | ביצועים | `sparkmoe.cpp:1014` | דגלי upstream שימושיים לא מועברים | A-03, A-08, R-12 |
| F21 | בינוני | סוכנים | `sparkmoe.cpp:106` | KV f16 בלבד כברירת מחדל | A-01 |
| F22 | בינוני | אבטחה | `http-facade.cpp:11` | אין CSP | S-04 |
| F23 | אסטרטגי | עסקי | `LICENSING.md` | רישיון לא-מסחרי | החלטה 17.2 |
| F24 | בינוני | סוכנים | `model_recommendation` | חישוב KV לפי כל השכבות גם במודלים היברידיים | A-01 |

### נספח ב': הפניות לקוד המתחרים

| נושא | קובץ | מה ללמוד |
| --- | --- | --- |
| מחבר Claude Code | `ollama/cmd/launch/claude.go` | רשימת משתני הסביבה, בדיקת התקנה, חלון הקשר |
| חלון הקשר אמיתי | `ollama/cmd/launch/context_window.go` | להעביר את ההקשר שנטען בפועל |
| מחבר OpenClaw | `ollama/cmd/launch/openclaw.go` | מיזוג בטוח לקובץ JSON של המשתמש, `contextWindow`, `reasoning`, `input` |
| מחברים נוספים | `ollama/cmd/launch/{codex,codex_app,opencode,cline,vscode,copilot,claude_desktop}.go` | איך כל סוכן מוגדר |
| דחיסה ל-Codex | `ollama/server/responses_compact.go` | middleware ל-`/v1/responses/compact` |
| לוג בקשות לאבחון | `ollama/server/inference_request_log.go` | הפעלה לפי משתנה, תיקייה זמנית |
| נתיבי API | `ollama/server/routes.go:2401` והלאה | רשימת הנתיבים לאמולציה |
| bun/uv ל-MCP | `jan/src-tauri/src/core/mcp/helpers.rs:500` | תרגום `npx`/`uvx` ונפילה למערכת |
| OAuth ל-MCP | `jan/src-tauri/src/core/mcp/oauth.rs` | |
| קיצוץ פלט כלים | `jan/src-tauri/src/core/mcp/truncate.rs` | הודעת קיצוץ מפורשת |
| יציבות קידומת | `jan/src-tauri/src/core/agent/prefix_stability.rs` | השוואת בייטים בין בקשות |
| Trusted Hosts | `jan/src-tauri/src/core/server/proxy.rs:577` | מדיניות Origin |
| תזמון מודלים | `llama-swap/internal/config` | `ttl`, `matrix`, `evict_cost`, `session_id`, `sendLoadingState` |
| MCP בשרת upstream | `tools/server/server-mcp.cpp` (במאגר הזה) | transport ל-stdio שאפשר לנצל |
| כלים מובנים upstream | `tools/server/server-tools.cpp` (במאגר הזה) | כלי קבצים ו-shell, runtime ב-docker |

### נספח ג': משתני סביבה למחבר Claude Code

המקור הוא `ollama/cmd/launch/claude.go` מנובמבר 2026. יש לאמת מול הגרסה המותקנת של Claude Code.

```text
ANTHROPIC_BASE_URL=http://127.0.0.1:18080
ANTHROPIC_AUTH_TOKEN=<local key>
ANTHROPIC_API_KEY=                      (ריק במכוון)
CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST=1
CLAUDE_CODE_USE_BEDROCK= / _VERTEX= / _FOUNDRY= (ריקים)
CLAUDE_CODE_ATTRIBUTION_HEADER=0        (שומר על מטמון ה-KV)
ENABLE_CLAUDEAI_MCP_SERVERS=false
CLAUDE_CODE_TOTAL_TOKENS_REMINDER=off
DISABLE_ERROR_REPORTING=1
DISABLE_FEEDBACK_COMMAND=1
CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY=1
CLAUDE_CODE_AUTO_MODE_SERVER=0
ANTHROPIC_DEFAULT_OPUS_MODEL / _SONNET_MODEL / _HAIKU_MODEL=<id>
CLAUDE_CODE_SUBAGENT_MODEL=<id>
CLAUDE_CODE_MAX_CONTEXT_TOKENS=<loaded ctx>
CLAUDE_CODE_AUTO_COMPACT_WINDOW=<ctx>   (רק בין 100K ל-1M)
CLAUDE_CODE_MAX_OUTPUT_TOKENS=<limit>
```

**מועמדים נוספים לבדיקה** (לא מופיעים במחבר של Ollama, ולכן יש לאמת מול התיעוד של הגרסה המותקנת לפני שימוש):

- `API_TIMEOUT_MS`: הגדלת timeout של בקשה, חשוב ל-prefill ארוך בחומרה חלשה.
- `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`: צמצום תעבורה לא הכרחית.

**הערות מימוש**:

1. `ANTHROPIC_BASE_URL` בלי `/v1`, כי Claude Code מוסיף `/v1/messages` בעצמו (המחבר הנוכחי כבר מוריד את `/v1`).
2. `CLAUDE_CODE_AUTO_COMPACT_WINDOW` מקבל רק ערכים בין 100K ל-1M (לפי ההערה ב-`claude.go`). בהקשר קטן מ-100K לא להגדיר אותו, ולהסתמך על `CLAUDE_CODE_MAX_CONTEXT_TOKENS`.
3. ההגדרות חלות רק על התהליך שנפתח, ולא נכתבות לפרופיל ה-shell או להגדרות הגלובליות של Claude Code. Jan 0.8.8 הוסיף כתיבה בטוחה לפרופיל ה-shell בבלוק מסומן, וזו אפשרות נוספת למשתמשים שמפעילים את Claude Code בעצמם.

### נספח ד': תבנית ספק ל-OpenClaw

נכתב בתוך `models.providers` של `~/.openclaw/openclaw.json`, במצב מיזוג, אחרי גיבוי הקובץ:

```json5
{
  models: {
    mode: "merge",
    providers: {
      sparkedge: {
        baseUrl: "http://127.0.0.1:18080/v1",
        apiKey: "<local key>",
        api: "openai-responses",
        models: [
          {
            id: "<stable model id>",
            name: "<display name> (Spark Edge)",
            reasoning: true,              // רק אם למודל יש יכולת חשיבה
            input: ["text"],              // "image" רק אם יש mmproj
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            contextWindow: 32768,         // ההקשר שנטען בפועל
            maxTokens: 8192
          }
        ]
      }
    }
  }
}
```

בנוסף: לסמן את המודל כ"טעון תמיד" ב-Spark Edge (בלי TTL), כי טעינה קרה היא סיבה נפוצה ל"תקיעה" לפי התיעוד של OpenClaw.

### נספח ה': קטלוג קודי שגיאה ראשוני

| קוד | HTTP | ניסיון חוזר | הסבר למשתמש (עברית) | פעולות מוצעות |
| --- | --- | --- | --- | --- |
| `SE-LOAD-INSUFFICIENT-MEMORY` | 507 | לא | אין מספיק זיכרון לטעינת המודל בהגדרות הנוכחיות | הקטנת הקשר, KV q8_0, הזרמה מ-SSD, טעינה בכל זאת |
| `SE-LOAD-FILE-MISSING` | 404 | לא | קובץ המודל לא נמצא במיקום השמור | עדכון מיקום, סריקה מחדש |
| `SE-LOAD-GGUF-CORRUPT` | 422 | לא | קובץ המודל פגום או שההורדה לא הושלמה | אימות SHA-256, הורדה מחדש |
| `SE-LOAD-ARCH-UNSUPPORTED` | 422 | לא | ארכיטקטורת המודל עדיין לא נתמכת במנוע הזה | עדכון מנוע |
| `SE-LOAD-MMPROJ-MISMATCH` | 422 | לא | קובץ הראייה לא מתאים למודל | בחירת mmproj אחר |
| `SE-LOAD-TIMEOUT` | 504 | כן | הטעינה נמשכת יותר מהצפוי | המתנה, בדיקת כונן |
| `SE-PAGING-LAYOUT-INCOMPATIBLE` | 422 | לא | מבנה המומחים בקובץ לא מתאים להזרמה מ-SSD | טעינה רגילה (mmap) |
| `SE-PAGING-CACHE-TOO-SMALL` | 422 | לא | מטמון המומחים קטן מהמינימום של המודל | הגדלת המטמון |
| `SE-PAGING-SHORT-READ` | 500 | כן | קריאה מהכונן נקטעה | בדיקת כונן, מעבר ל-buffered |
| `SE-PAGING-READ-TIMEOUT` | 504 | כן | הכונן לא הגיב בזמן | בדיקת כונן, הפחתת I/O workers |
| `SE-PAGING-DIRECT-UNSUPPORTED` | - | - | I/O ישיר לא נתמך כאן, נעשה מעבר אוטומטי ל-buffered (אזהרה) | אין |
| `SE-CTX-EXCEEDED` | 400 | לא | השיחה ארוכה מההקשר שהוגדר | דחיסה, הגדלת הקשר |
| `SE-CTX-UBATCH-MTP` | 422 | לא | ה-microbatch קטן מדי ל-MTP עם הגדרה זו | הגדלת מטמון, הקטנת draft, כיבוי MTP |
| `SE-ENGINE-START-FAILED` | 503 | כן | מנוע ההרצה לא עלה | פתיחת לוג, מנוע קודם |
| `SE-ENGINE-CRASHED` | 500 | כן | מנוע ההרצה קרס ומופעל מחדש | המתנה, Safe mode |
| `SE-ENGINE-HUNG` | 503 | כן | מנוע ההרצה לא מגיב | הפעלה מחדש |
| `SE-ENGINE-CPU-UNSUPPORTED` | 422 | לא | המעבד לא תומך במנוע שנבחר (למשל AVX2) | מנוע כללי |
| `SE-REQ-MODEL-NOT-FOUND` | 404 | לא | המודל המבוקש לא קיים בספרייה | רשימת מודלים |
| `SE-REQ-INVALID` | 400 | לא | הבקשה לא תקינה | פירוט השדה |
| `SE-REQ-TEMPLATE-FAILED` | 422 | לא | תבנית הצ'אט של המודל נכשלה עם הבקשה הזו | override לתבנית |
| `SE-BUSY-QUEUE-FULL` | 429 | כן | יותר מדי בקשות ממתינות | המתנה |
| `SE-BUSY-MODEL-LOADING` | 503 | כן | המודל נטען | המתנה לפי `Retry-After` |
| `SE-BUSY-DRAINING` | 503 | כן | Spark Edge נעצר או מופעל מחדש | המתנה |
| `SE-AUTH-MISSING` | 401 | לא | חסר מפתח גישה | הגדרת מפתח |
| `SE-AUTH-INVALID` | 401 | לא | מפתח גישה שגוי | |
| `SE-AUTH-ORIGIN` | 403 | לא | הבקשה הגיעה ממקור לא מורשה | Trusted Hosts |
| `SE-MCP-START-FAILED` | 502 | כן | שרת הכלים לא עלה | לוג השרת, התקנת runtime |
| `SE-MCP-TOOL-TIMEOUT` | 504 | כן | הכלי לא הגיב בזמן | הגדלת timeout |
| `SE-MCP-OAUTH-FAILED` | 401 | לא | ההתחברות לשרת הכלים נכשלה | התחברות מחדש |
| `SE-MCP-TOOL-DENIED` | 403 | לא | המשתמש דחה את הפעלת הכלי | |
| `SE-DL-FAILED` | 502 | כן | ההורדה נכשלה | המשך הורדה |
| `SE-DL-CHECKSUM` | 422 | לא | הקובץ שהורד לא תואם לחתימה | הורדה מחדש |
| `SE-DL-NO-SPACE` | 507 | לא | אין מספיק מקום בכונן | ניקוי, כונן אחר |
| `SE-DL-GATED` | 403 | לא | המודל דורש אישור תנאים ב-Hugging Face | פתיחת הדף, טוקן HF |

### נספח ו': סכמת `spark_timings` ואירוע לוג

**הרחבה בתשובה הסופית** (בגוף התשובה הלא-זורמת, ובאירוע האחרון בזרם):

```json
{
  "spark_timings": {
    "request_id": "req_7f3a",
    "queue_ms": 12,
    "model_load_ms": 0,
    "template_ms": 31,
    "cache": { "source": "ram", "slot": 0, "prompt_tokens": 21544, "cached_tokens": 21102, "diverged_at": 21102 },
    "prefill": { "tokens": 442, "ms": 6120, "tok_per_s": 72.2 },
    "mtp_catchup_ms": 840,
    "first_token_ms": 7004,
    "decode": { "tokens": 412, "ms": 41207, "tok_per_s": 10.0, "mtp_drafted": 300, "mtp_accepted": 214 },
    "paging": { "hits": 18231, "misses": 2210, "bytes_read": 1842309120, "wait_ms": 9120, "evictions": 2180 },
    "total_ms": 48211
  }
}
```

הערות:

1. `paging` הוא הפרש מונים בבקשה הזו בלבד. עם `parallel = 1` זה מדויק. עם כמה slots זה יהיה הערכה, ויש לסמן זאת.
2. השדות מופיעים רק כשהלקוח לא מבקש תאימות קפדנית (כותרת `X-Spark-Timings: off` מכבה אותם), כדי לא לשבור לקוחות שבודקים סכמה.

**אירוע לוג** ראו 7.3.

### נספח ז': מיפוי אמולציות API

**Ollama -> Spark Edge**

| נתיב Ollama | מימוש |
| --- | --- |
| `GET /api/version` | גרסת Spark Edge בפורמט של Ollama |
| `GET /api/tags` | הספרייה: `name`, `model`, `size`, `digest` (hash חלקי), `details` (family, parameter_size, quantization_level) |
| `POST /api/show` | metadata מ-GGUF, תבנית, `capabilities` (completion, tools, thinking, vision), `model_info` עם `context_length` |
| `GET /api/ps` | מודלים טעונים, `size`, `size_vram`, `context_length`, `expires_at` |
| `POST /api/chat` | המרה ל-`/v1/chat/completions`, זרם NDJSON (לא SSE), `think`, `tools`, `format` (JSON schema), `options` -> sampling, `keep_alive` -> TTL |
| `POST /api/generate` | המרה ל-`/completion`, כולל `raw` ו-`images` |
| `POST /api/embed`, `/api/embeddings` | המרה ל-`/v1/embeddings` |
| `POST /api/pull` | המרה להורדה מ-HF (רק `hf.co/...`), התקדמות כ-NDJSON |
| `DELETE /api/delete` | הסרה מהספרייה (העברה לסל, בלי מחיקת קובץ בלי אישור) |

הפורט: אופציה להאזין גם ב-11434 כשאין Ollama מותקן, כדי שאפליקציות שמחפשות Ollama יעבדו בלי הגדרה.

**LM Studio REST -> Spark Edge**

| נתיב LM Studio | מימוש |
| --- | --- |
| `GET /api/v1/models` | הספרייה בפורמט `models: [{type: "llm", key, display_name, loaded_instances, max_context_length, ...}]` |
| `POST /api/v1/models/load` | טעינה עם `context_length` ופרמטרים, כולל TTL |
| `POST /api/v1/models/unload` | פריקה |
| `POST /api/v1/chat` | המרה לצ'אט עם אירועים: `prompt_processing.start`, `prompt_processing.progress`, `reasoning.start`, `reasoning.delta`, `message.delta`, `chat.end` (עם `stats`) |

הפורט: אופציה להאזין ב-1234 כשאין LM Studio פועל. כך SmartiAI עובד מיד, בלי שינוי ב-`local_server_url`.

### נספח ח': חבילת בדיקות סוכנים

| בדיקה | סוכנים | מה נבדק | הצלחה |
| --- | --- | --- | --- |
| ATS-01 קריאת כלי | כולם | בקשה שדורשת כלי אחד | קריאה תקינה, ארגומנטים בפורמט JSON תקין |
| ATS-02 כלים במקביל | Claude Code, Codex, OpenClaw | שני כלים בתשובה אחת | שתי קריאות |
| ATS-03 עריכת קובץ | Claude Code, Codex, OpenCode | שינוי פונקציה בקובץ בתיקייה זמנית | הקובץ שונה, בדיקה עוברת |
| ATS-04 רב-סבב | כולם | שלושה סבבים עם תוצאות כלים | הסבב השלישי משתמש בתוצאות הקודמות |
| ATS-05 פגיעה במטמון | כולם | אותו פרומפט מערכת פעמיים | `cached_tokens` לפחות 90% |
| ATS-06 בקשות רקע | Claude Code | כותרת או subagent במקביל לבקשה ראשית | הבקשה הראשית לא מאבדת את המטמון |
| ATS-07 הקשר מלא | Claude Code, Codex | שיחה שמגיעה לגבול | שגיאת `context_length_exceeded` ודחיסה, בלי מחיקה שקטה |
| ATS-08 טעינה קרה | כולם | בקשה כשהמודל לא טעון | הלקוח מקבל סטטוס או ping ולא timeout |
| ATS-09 קריסה | כולם | הריגת המנוע באמצע | שגיאה תקנית, ניסיון חוזר מצליח אחרי התאוששות |
| ATS-10 חשיבה | כולם | `reasoning_effort` ו-`thinking` | חשיבה מופרדת מהטקסט, כיבוי עובד |
| ATS-11 Codex compact | Codex | דחיסה | `/v1/responses/compact` מחזיר תשובה תקינה |
| ATS-12 SmartiAI progress | SmartiAI | prefill ארוך | התקדמות מוצגת |

### נספח ט': מילון מונחים

| מונח | הסבר |
| --- | --- |
| MoE | Mixture of Experts. מודל שבו כל טוקן משתמש רק בחלק קטן מהמשקלים (המומחים) |
| הזרמת מומחים (paging) | קריאת משקלי המומחים מה-SSD לפי הצורך לתוך מטמון מוגבל ב-RAM |
| prefill | עיבוד הפרומפט לפני יצירת הטוקן הראשון |
| decode | יצירת טוקנים אחד אחרי השני |
| TTFT | Time To First Token. הזמן עד הטוקן הראשון |
| KV cache | זיכרון של ה-attention לכל טוקן שכבר עובד. מאפשר לא לחשב מחדש |
| מטמון פרומפטים | שמירת KV של קידומות משותפות בין בקשות |
| ubatch / microbatch | מספר הטוקנים שמעובדים יחד בצעד חישוב אחד |
| MTP | Multi-Token Prediction. ראש נוסף במודל שמנחש כמה טוקנים קדימה |
| draft / speculative decoding | ניחוש טוקנים בזול ואימות במודל הגדול |
| Router | מצב של llama-server שמנהל כמה תהליכי מודל |
| slot | ערוץ עיבוד אחד בשרת. כל slot מחזיק KV של שיחה |
| context shift | מחיקת טוקנים ישנים כשההקשר מתמלא |
| mmproj | קובץ ה-projector של מודל ראייה |
| MCP | Model Context Protocol. פרוטוקול סטנדרטי לחיבור כלים ומקורות מידע למודלים |
| stdio / Streamable HTTP | שני סוגי חיבור לשרתי MCP: תהליך מקומי או שרת HTTP |
| EcoQoS | מצב חיסכון של Windows 11 שמריץ תהליכים ברקע על ליבות חסכוניות |
| IOCP | I/O Completion Port. מנגנון I/O אסינכרוני יעיל של Windows |
| guardrail | בדיקת זיכרון לפני טעינה שמונעת קריסה או קיפאון |
| provenance | תיעוד מלא של גרסה, הגדרות וחומרה לכל מדידה |

---

## סיום

המסמך הזה הוא תוכנית ולא מימוש. הצעד המומלץ הבא הוא גרסה 0.6 (פרק 15.2), שמתחילה ב-R-01, E-01, E-02 ו-A-05. אלה שינויים מבודדים במנהל, בלי נגיעה בקבצי upstream, והם מסירים את החסמים הגדולים ביותר לעבודה עם סוכנים.

יש לעדכן את המסמך אחרי כל גרסה: לסמן פריטים שהושלמו ב-Backlog, לעדכן את טבלת הממצאים, ולהוסיף קישורים לקבצי התוצאות.



