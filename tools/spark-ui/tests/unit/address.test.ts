// The Hebrew texts speak to one reader: an instruction is "choose" to one person, not to many and not "one chooses".
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import catalog from '../../../sparkmoe/errors.json';

const messages = join(__dirname, '..', '..', 'src', 'lib', 'i18n', 'messages');
const letter = '[\\u0590-\\u05FF]';
const words = (list: string) => list.trim().split(/\s+/).join('|');

// Words that can only speak to many readers. "חזרו" and "עברו" also mean "they came back", so they are not here.
const many = words(`
	בחרו נסו הקלידו לחצו כתבו שמרו פתחו סגרו הוסיפו הורידו הפעילו עצרו בדקו חברו התחברו הזינו הדביקו העתיקו שחררו גררו ודאו שימו תנו קראו
	השתמשו הגדירו צרו מחקו סמנו החליפו חכו המתינו הריצו אפשרו אשרו הסירו התקינו עדכנו שלחו ראו הגבילו פנו הקטינו הגדילו תקנו שנו כבו הדליקו טענו
	תרצו תוכלו תבחרו תראו תשנו תצטרכו תלחצו תכתבו תשלחו תפתחו תסגרו תורידו תוסיפו תטענו
	לכם שלכם אתכם אתם אליכם אצלכם עליכם מכם בכם ברוכים
	כתבתם בחרתם שיניתם עשיתם הוספתם הורדתם פתחתם סימנתם התחלתם ביקשתם הפעלתם טענתם`);
// "One chooses" where the text means "choose": at the start of a sentence, or after "when", "after" and "before".
const nobody = words(`
	בוחרים מורידים מוסיפים מקלידים לוחצים כותבים משנים מפעילים פותחים סוגרים מזינים מדביקים מחברים שומרים מוחקים גוררים מתחילים מסמנים מתקינים
	מחליפים מצרפים מאשרים מעתיקים ממלאים מכבים מדליקים מריצים שולחים רוצים משתמשים עורכים מגדירים מעבירים מקישים מחפשים קובעים מבקשים מרחפים
	מסירים פורקים טוענים מודדים מכניסים מייבאים מייצאים מגדילים מקטינים יוצרים מנתקים מפסיקים עוצרים מקליטים מדברים מבטלים`);

const toMany = new RegExp(`(?<!${letter})(?:ו|ש|כש)?(?:${many})(?!${letter})`);
const toNobody = new RegExp(`(?:^|[.:;!?] |או |(?<!${letter})(?:כש|אחרי ש|לפני ש))(?:${nobody})(?!${letter})`);

function texts(): [string, string][] {
	const found: [string, string][] = Object.entries(catalog).map(([code, entry]) => [code, entry.he]);
	for (const file of readdirSync(messages).filter((name) => /^he.*\.ts$/.test(name))) {
		for (const [index, line] of readFileSync(join(messages, file), 'utf8').split('\n').entries()) {
			for (const [, , text] of line.matchAll(/(['"`])((?:\\.|(?!\1).)*)\1/g)) if (text && /[\u0590-\u05FF]/.test(text)) found.push([`${file}:${index + 1}`, text]);
		}
	}
	return found;
}

describe('the Hebrew texts speak to one reader', () => {
	it('finds the words that it looks for', () => {
		for (const text of ['בחרו מודל', 'כדאי לבדוק, ונסו שוב', 'המודלים שלכם']) expect(text).toMatch(toMany);
		for (const text of ['בוחרים מודל מהרשימה', 'נשמר כשסוגרים את החלון', 'אין מודל. מורידים אחד']) expect(text).toMatch(toNobody);
		for (const text of ['בחר מודל', 'השלבים שבוחרים את המילה הבאה', 'ההגדרות חזרו לברירות המחדל']) {
			expect(text).not.toMatch(toMany);
			expect(text).not.toMatch(toNobody);
		}
	});

	it('has no text for many readers, and none for nobody', () => {
		const all = texts();
		expect(all.length).toBeGreaterThan(2000);
		expect(all.filter(([, text]) => toMany.test(text) || toNobody.test(text))).toEqual([]);
	});
});
