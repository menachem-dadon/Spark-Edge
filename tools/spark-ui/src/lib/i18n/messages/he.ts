// Hebrew is the source language. Every key here must exist in en.ts too (the type check enforces it).
// Each area of the app keeps its messages in a file of its own (he-<area>.ts), spread in here.
import { heShell } from './he-shell';
import { heModels } from './he-models';
import { heSettings } from './he-settings';
import { heChat } from './he-chat';
import { heSampling } from './he-sampling';
import { heTools } from './he-tools';
import { heAgents } from './he-agents';
import { heServer } from './he-server';
import { heActivity } from './he-activity';

export const he = {
	...heShell,
	...heModels,
	...heSettings,
	...heChat,
	...heSampling,
	...heTools,
	...heAgents,
	...heServer,
	...heActivity,
	'common.close': 'סגירה',
	'common.cancel': 'ביטול',
	'common.undo': 'ביטול',
	'common.next': 'הבא',
	'common.back': 'הקודם',
	'common.save': 'שמירה',

	'time.now': 'עכשיו',
	'time.todayOnly': 'היום',
	'time.yesterdayOnly': 'אתמול',
	'time.today': 'היום {time}',
	'time.yesterday': 'אתמול {time}',

	'level.basic': 'רגיל',
	'level.advanced': 'מתקדם',
	'level.developer': 'מפתח',

	'theme.light': 'בהיר',
	'theme.dark': 'כהה',
	'theme.system': 'לפי Windows',

	'language.he': 'עברית',
	'language.en': 'אנגלית',

	'window.minimize': 'מזעור',
	'window.maximize': 'הגדלה',
	'window.restore': 'שחזור גודל',
	'window.close': 'סגירה',

	'prefs.localeSaveFailed': 'השפה לא נשמרה אצל Spark Edge, ולכן היא חלה רק בחלון הזה.',

	'gallery.title': 'גלריית רכיבים',
	'gallery.sub': 'כל רכיבי הבסיס של הממשק, בבהיר ובכהה, בעברית ובאנגלית. כל מסך בממשק בנוי מהם.',
	'gallery.display': 'התצוגה',
	'gallery.language': 'שפה',
	'gallery.languageDesc': 'שפת הממשק. נשמרת אצל Spark Edge, ומשנה גם את תפריט המגש.',
	'gallery.theme': 'בהיר או כהה',
	'gallery.themeDesc': '"לפי Windows" עובר אוטומטית יחד עם המחשב.',
	'gallery.level': 'רמת פירוט',
	'gallery.levelDesc': 'רגיל מסתיר את הגדרות המנוע. מתקדם מוסיף כלים, שרת ופעילות. מפתח מראה הכול, כולל מונים גולמיים.',
	'gallery.frame': '{theme} · {language}',
	'gallery.sections': 'רכיבים',

	'gallery.buttons': 'כפתורים',
	'gallery.buttonsDesc': 'ראשי לפעולה העיקרית במסך, רגיל לשאר, שקוף לפעולות משניות, ואדום לפעולה שמוחקת.',
	'gallery.btnSaveRun': 'שמירה והפעלה',
	'gallery.btnTest': 'בדיקת חיבור',
	'gallery.btnRemove': 'הסרה מהספרייה',
	'gallery.btnCopy': 'העתקה',
	'gallery.btnShowAgain': 'הצגה שוב',
	'gallery.btnManageModels': 'ניהול מודלים',
	'gallery.iconSidebar': 'הגדרות השיחה',
	'gallery.iconMore': 'פעולות על השיחה',

	'gallery.switches': 'מתג',
	'gallery.switchesDesc': 'הפעלה וכיבוי של הגדרה. השינוי חל מיד, בלי כפתור שמירה.',
	'gallery.switchMica': 'שקיפות Mica',
	'gallery.switchMotion': 'צמצום תנועה',
	'gallery.switchBattery': 'חיסכון בסוללה',

	'gallery.segmented': 'בורר מקטעים',
	'gallery.segmentedDesc': 'בחירה אחת מתוך כמה אפשרויות קצרות שנראות כולן יחד.',
	'gallery.width': 'רוחב הקריאה',
	'gallery.widthNarrow': 'צר',
	'gallery.widthNormal': 'רגיל',
	'gallery.widthWide': 'רחב',
	'gallery.permission': 'הרשאה לכלי',
	'gallery.permAsk': 'לשאול',
	'gallery.permAlways': 'תמיד',
	'gallery.permBlock': 'לחסום',
	'gallery.modelTabs': 'אזורי המודלים',
	'gallery.tabLibrary': 'הספרייה שלי',
	'gallery.tabDiscover': 'גילוי והורדה',
	'gallery.tabDownloads': 'הורדות',

	'gallery.fields': 'שדות',
	'gallery.fieldsDesc': 'טקסט, מספר, נתיב, בחירה מרשימה, טקסט ארוך ומחוון.',
	'gallery.searchSetting': 'חיפוש הגדרה',
	'gallery.connectionName': 'שם החיבור',
	'gallery.connectionNameValue': 'המחשב בעבודה',
	'gallery.projectFolder': 'תיקיית הפרויקט',
	'gallery.projectFolderHint': 'הסוכן ייפתח בתיקייה הזו ויעבוד על הקבצים שבה.',
	'gallery.defaultModel': 'מודל ברירת מחדל',
	'gallery.pasteLength': 'טקסט ארוך מודבק כקובץ',
	'gallery.systemPrompt': 'הנחיית מערכת',
	'gallery.systemPromptValue': 'עונים בעברית, בקצרה ובדיוק. כשיש מספרים, מסבירים מה הם אומרים.',
	'gallery.textSize': 'גודל הטקסט בשיחה',
	'gallery.unlimited': 'ללא הגבלה',

	'gallery.rows': 'שורות הגדרה',
	'gallery.rowsDesc': 'כל הגדרה היא שורה: אייקון, שם, הסבר קצר, והפקד בצד. שורות מתקדמות ושורות מפתח מופיעות רק ברמה שלהן.',
	'gallery.groupReading': 'קריאה',
	'gallery.rowTextSizeDesc': 'משנה רק את טקסט ההודעות, לא את התפריטים.',
	'gallery.rowWidthDesc': 'כמה רחבה עמודת ההודעות במסך רחב.',
	'gallery.rowMotionDesc': 'מכבה אנימציות. נדלק לבד אם Windows מבקש פחות תנועה.',
	'gallery.groupModelNames': 'שמות המודלים',
	'gallery.rowTabs': 'לשוניות לשיחות פתוחות',
	'gallery.rowTabsDesc': 'כל שיחה שפותחים נשארת כלשונית מעל השיחה, כמו בדפדפן, ועוברים ביניהן בלחיצה.',
	'gallery.groupDeveloper': 'מפתח',
	'gallery.rowCss': 'עיצוב מותאם אישית (CSS)',
	'gallery.rowCssDesc': 'קוד CSS שנטען מעל העיצוב של Spark Edge. משנה רק את המראה. מוחקים אותו כדי לחזור למקור.',

	'gallery.dialogs': 'חלון',
	'gallery.dialogsDesc': 'משימה קצרה שנפתחת מעל המסך ולא מוציאה ממנו. Esc או לחיצה מחוץ לחלון סוגרים אותו.',
	'gallery.openDialog': 'פתיחת חלון',
	'gallery.dialogTitle': 'חיבור Claude Code',
	'gallery.dialogModel': 'המודל שהסוכן ישתמש בו',
	'gallery.dialogModelHint': 'לסוכן מומלץ מודל עם כלים והקשר ארוך.',

	'gallery.page': 'מסגרת של מסך',
	'gallery.pageDesc': 'הכותרת והכפתורים נשארים במקום, ורק התוכן נגלל. בעמוד פנימי יש חץ חזרה בתחילת הכותרת, ו-Alt עם החץ לאותו כיוון חוזר.',
	'gallery.pageTitle': 'Qwen3 30B A3B',
	'gallery.pageBack': 'חזרה לגלריה',
	'gallery.pageRow': 'הגדרה {n}',

	'gallery.menus': 'תפריטים',
	'gallery.menusDesc': 'תפריט פעולות נפתח מכפתור, מלחיצה ימנית או מ-Shift+F10. חלון בחירה מציג אפשרויות עם הסבר.',
	'gallery.menuRename': 'שינוי שם',
	'gallery.menuPin': 'הצמדה',
	'gallery.menuDuplicate': 'שכפול לשיחה חדשה',
	'gallery.menuExport': 'ייצוא',
	'gallery.menuDelete': 'העברה לסל המחזור',
	'gallery.contextTarget': 'לחיצה ימנית כאן פותחת תפריט. במקלדת: Shift+F10 כשהמיקוד כאן.',
	'gallery.menuChose': 'נבחר: {item}',
	'gallery.levelPicker': 'בחירת רמת פירוט',
	'gallery.levelBasicDesc': 'שיחות, מודלים וסוכנים, בלי מספרים טכניים',
	'gallery.levelAdvancedDesc': 'גם כלים, שרת, פעילות וכל הגדרות המנוע העיקריות',
	'gallery.levelDeveloperDesc': 'הכול, כולל מונים גולמיים והגדרות נדירות',
	'gallery.levelMore': 'מה מוצג בכל רמה',

	'gallery.toasts': 'הודעה קופצת',
	'gallery.toastsDesc': 'אישור קצר לפעולה שהצליחה. נעלמת לבד, ונשארת כל עוד העכבר או המקלדת עליה.',
	'gallery.showToast': 'הצגת הודעה',
	'gallery.showUndoToast': 'הודעה עם ביטול',
	'gallery.toastCopied': 'הכתובת של OpenAI הועתקה.',
	'gallery.toastDeleted': 'השיחה הועברה לסל המחזור.',
	'gallery.toastRestored': 'השיחה שוחזרה.',

	'gallery.levels': 'רמות פירוט',
	'gallery.levelsDesc': 'כל דבר שייך לרמה. תגית מסמנת מה מתקדם ומה למפתחים, ותוכן מעל הרמה שנבחרה לא מוצג בכלל.',
	'gallery.levelAll': 'מוצג בכל הרמות',
	'gallery.levelAdvancedUp': 'מוצג במתקדם ובמפתח',
	'gallery.levelDeveloperOnly': 'מוצג רק במפתח',

	'gallery.signature': 'אייקונים וחתימה',
	'gallery.signatureDesc': 'סימן המותג, חלת המומחים, וכל האייקונים בעובי קו אחיד.',

	'gallery.tokens': 'ערכי העיצוב',
	'gallery.tokensDesc': 'הצבעים של הערכה. כל צבע בממשק מגיע מכאן.'
} as const;
