import type { DB, Lead, Member, Template } from "./types";
import { ymd } from "./format";

/** נתוני דמו — תאריכים יחסיים להיום כדי שהדמו תמיד ייראה עדכני */
const at = (days: number, h = 0, m = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(h, m, 0, 0);
  return d.toISOString();
};
const day = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return ymd(d);
};
const monthsAgo = (n: number, dd = 10) => {
  const d = new Date();
  d.setMonth(d.getMonth() - n, dd);
  return ymd(d);
};

export const DEFAULT_TEMPLATES: Template[] = [
  { id: "t1", sort: 1, name: "👋 הודעת היכרות", description: "לליד חדש, בפעם הראשונה",
    body: "היי {שם}! 🎉 כאן {השם שלי} מ{עסק}. ראינו שהשארתם פרטים ל{אירוע} ב-{תאריך}, מזל טוב! מתי נוח לכם לשיחה קצרה?" },
  { id: "t2", sort: 2, name: "🔁 פולואפ: לא ענו", description: "אחרי 2 ימים בלי תשובה",
    body: "היי {שם} 😊 רק מוודאת שההודעה הקודמת הגיעה. נשמח לשמוע על ה{אירוע} ולהתאים לכם הצעה. מתאים לכם לדבר מחר בערב?" },
  { id: "t3", sort: 3, name: "📅 אישור פגישה", description: "יום לפני הפגישה, עם שעה ומקום",
    body: "היי {שם}, רק מזכירה שנפגשים {פגישה}. מחכים לכם! אם משהו משתנה, תכתבו לי כאן 🙏" },
  { id: "t4", sort: 4, name: "📄 בדיקה אחרי הצעת מחיר", description: "3 ימים אחרי שליחת ההצעה",
    body: "היי {שם}, רציתי לבדוק אם יצא לכם לעבור על הצעת המחיר ששלחנו. יש שאלות? אשמח לעבור עליה יחד בטלפון." },
  { id: "t5", sort: 5, name: "💳 תזכורת מקדמה", description: "אחרי שסגרו",
    body: "היי {שם}, איזה כיף שסגרנו! 🥂 כדי לשריין את התאריך ({תאריך}) נשמח לקבל את המקדמה. פרטי ההעברה מצורפים." },
  { id: "t6", sort: 6, name: "🙏 תודה אחרי האירוע", description: "בקשת המלצה וביקורת בגוגל",
    body: "היי {שם}, תודה שבחרתם בנו! היה אירוע מדהים ❤️ נשמח מאוד אם תכתבו לנו כמה מילים בגוגל, זה עוזר לנו המון." },
];

const L = (p: Partial<Lead> & Pick<Lead, "id" | "name" | "phone" | "status">): Lead => ({
  event_type: "חתונה",
  source: "פייסבוק",
  created_at: at(-10),
  ...p,
});

export function demoDB(): DB {
  // לקוחות לדוגמה, מספרים עגולים: ליד חדש · הצעת מחיר · אירוע סגור (ועוד שני אירועים סגורים בלי כסף, ל"לינקים לזוגות")
  const leads: Lead[] = [
    L({ id: "l1", assigned_to: "m-arad", name: "דנה ויובל", phone: "050-0000001", event_type: "חתונה", event_date: day(300), guests: 300, source: "פייסבוק",
      status: "new", next_followup: at(0, 10), followup_note: "ליד חדש: לשלוח הודעת היכרות", created_at: at(-1, 20) }),
    L({ id: "l2", assigned_to: "m-liel", name: "משפחת לוי", phone: "050-0000002", event_type: "בר מצווה", event_date: day(120), guests: 150, source: "המלצה",
      status: "quote", price: 20000,
      money_items: JSON.stringify([{ id: "mq1", service: "הפקת בר מצווה", supplier: "רבר הפקות", price: 20000, show_client: true }]), next_followup: at(0, 12), followup_note: "לבדוק אם ראו את הצעת המחיר", last_contact: at(-3, 12), created_at: at(-10) }),
    L({ id: "l3", assigned_to: "m-gal", name: "שירן ועומר", phone: "050-0000003", event_type: "חתונה", event_date: day(20), guests: 400, source: "אינסטגרם",
      venue: "אולם הגן", status: "won", price: 30000, last_contact: at(-5), created_at: at(-60), event_file_url: "https://docs.google.com/spreadsheets/d/1DemoEventFileDemoEventFileDemo000001/edit",
      money_items: JSON.stringify([
        { id: "mi1", service: "הפקה וניהול האירוע", supplier: "רבר הפקות", price: 9000, show_client: true },
        { id: "mi2", service: "צילום", supplier: "סטודיו לדוגמה", price: 8000, show_client: true, cost: 6000, cost_paid: { date: day(-5), amount: 6000, method: "transfer" } },
        { id: "mi3", service: "דיג׳יי", supplier: "די ג׳יי לדוגמה", price: 8000, show_client: true, cost: 6500 },
        { id: "mi4", service: "תאורה והגברה", supplier: "תאורה והגברה", price: 5000, show_client: true, cost: 3800 },
      ]),
      money_plan: JSON.stringify([
        { id: "mp1", name: "מקדמה", amount: 10000, due: monthsAgo(1), paid: { date: monthsAgo(1), amount: 10000, method: "transfer" } },
        { id: "mp2", name: "תשלום ביניים", amount: 5000, due: day(-2), paid: { date: day(-2), amount: 5000, method: "bit" } },
        { id: "mp3", name: "תשלום סופי", amount: 15000, due: day(13) },
      ]),
      contacts: JSON.stringify([{ id: "c1", name: "שירן", role: "כלה", phone: "050-0000003" }, { id: "c2", name: "עומר", role: "חתן", phone: "050-0000015" }, { id: "c3", name: "רונית", role: "אמא של הכלה", phone: "050-0000013" }]) }),
    // עוד שני אירועים סגורים (בלי כסף), כדי שב"🔗 לינקים לזוגות" יהיה מה לראות: אחד עם דף פעיל ואחד כבוי
    L({ id: "l4", assigned_to: "m-arad", name: "נועה ואיתי", phone: "050-0000004", event_type: "חתונה", event_date: day(48), guests: 220, source: "המלצה",
      venue: "חוות הגפן", status: "won", last_contact: at(-9), created_at: at(-80) }),
    L({ id: "l5", assigned_to: "m-liel", name: "מיכל ודניאל", phone: "050-0000005", event_type: "חתונה", event_date: day(140), guests: 300, source: "פייסבוק",
      venue: "אחוזת הים", status: "won", last_contact: at(-14), created_at: at(-40) }),
  ];

  return {
    leads,
    activities: [
      { id: "a1", lead_id: "l1", kind: "created", text: "ליד חדש נכנס מפייסבוק", at: at(-1, 20) },
      { id: "a2", lead_id: "l2", by: "m-liel", kind: "status", text: "נשלחה הצעת מחיר ₪20,000", at: at(-3, 12) },
      { id: "a3", lead_id: "l3", by: "m-gal", kind: "status", text: 'שלב שונה ל"לקוח סגור"', at: at(-45) },
      { id: "a4", lead_id: "l3", by: "m-gal", kind: "payment", text: "💳 נרשם תשלום: מקדמה ₪10,000 (העברה)", at: at(-45) },
    ],
    guests: [
      { id: "g1", lead_id: "l3", name: "משפחת דוגמה", phone: "050-0000201", side: "bride", group_name: "משפחה", count: 4, rsvp: "yes", added_by: "couple", created_at: at(-5, 20) },
      { id: "g2", lead_id: "l3", name: "חבר מהצבא", phone: "050-0000202", side: "groom", group_name: "צבא", count: 2, rsvp: "pending", added_by: "couple", created_at: at(-5, 20) },
      { id: "g3", lead_id: "l3", name: "קולגה מהעבודה", side: "both", group_name: "עבודה", count: 1, rsvp: "no", added_by: "couple", created_at: at(-4, 21) },
      { id: "g4", lead_id: "l3", name: "דודה לדוגמה", phone: "050-0000204", side: "bride", group_name: "משפחה", count: 2, rsvp: "maybe", table_no: "3", added_by: "ספיר", created_at: at(-2, 12) },
    ],
    files: [
      { id: "f1", lead_id: "l3", kind: "contract", name: "חוזה שירן ועומר", url: "https://example.com/contract-shiran-omer.pdf", uploaded_by: "m-gal", created_at: at(-20, 11) },
      { id: "f2", supplier_id: "sp2", kind: "quote", name: "הצעת מחיר 2027", url: "https://example.com/studio-quote.pdf", uploaded_by: "m-liel", created_at: at(-9, 15) },
    ],
    tasks: [
      { id: "tk1", title: "לשלוח לשירן ועומר את הלו״ז הסופי", assignee: "m-arad", due: day(2), status: "open", lead_id: "l3", created_by: "m-gal", created_at: at(-2, 10) },
      { id: "tk2", title: "לאשר שעת הגעה עם התאורה", assignee: "m-arad", due: day(-1), status: "open", lead_id: "l3", notes: "האולם מבקש לא לפני 16:00", created_by: "m-gal", created_at: at(-4, 9) },
      { id: "tk3", title: "להזמין כרטיסי ביקור חדשים", assignee: "m-sapir", due: day(5), status: "open", created_by: "m-liel", created_at: at(-1, 14) },
      { id: "tk4", title: "לעדכן מחירון ספקים לשנה הבאה", assignee: "m-gal", status: "open", created_by: "m-gal", created_at: at(-6, 11) },
      { id: "tk5", title: "להעלות תמונות מהאירוע הקודם", assignee: "m-sapir", status: "done", created_by: "m-sapir", created_at: at(-8, 12) },
    ],
    suppliers: [
      { id: "sp1", category: "venue", name: "אולם הגן", instagram: "example_venue", phone: "050-0000014", region: "מרכז", price_min: 180, price_max: 260, notes: "מחיר למנה", active: true },
      { id: "sp2", category: "photo", name: "סטודיו לדוגמה", instagram: "example_studio", phone: "050-0000011", notes: "מחיר מיוחד ללקוחות רבר", active: true, contract_url: "https://example.com/contract-studio.pdf", contract_note: "10% הנחה ללקוחות רבר", contract_until: day(20) },
      { id: "sp3", category: "photo", name: "צלם לדוגמה ב", instagram: "example_photo_b", region: "צפון", price_min: 7000, active: true },
      { id: "sp4", category: "dj", name: "די ג׳יי לדוגמה", instagram: "example_dj", phone: "050-0000010", contact_name: "רון", region: "מרכז", price_min: 6000, price_max: 9000, active: true },
      { id: "sp5", category: "flowers", name: "פרחים לדוגמה", instagram: "example_flowers", region: "מרכז", active: true },
      { id: "sp6", category: "attraction", name: "עמדת צילום לדוגמה", instagram: "example_booth", active: true },
      { id: "sp7", category: "catering", name: "קייטרינג לדוגמה", active: false },
    ],
    calendar_items: [
      { id: "c1", kind: "meeting", title: "פגישה: משפחת לוי", start: at(1, 18), ends_at: at(1, 19), location: "במשרד", lead_id: "l2" },
      { id: "c2", kind: "event", title: "סיור באולם הגן עם שירן ועומר", start: at(1, 17, 30), ends_at: at(1, 18, 30), location: "אולם הגן", lead_id: "l3", cat: "k_tour" },
      { id: "c3", kind: "meeting", title: "ישיבת צוות שבועית", start: at(2, 10), ends_at: at(2, 11), cat: "k_team" },
    ],
    templates: DEFAULT_TEMPLATES,
    payments: [],
    expenses: [
      { id: "x1", date: day(-20), amount: 4500, category: "שכירות", supplier: "משרד לדוגמה" },
      { id: "x2", date: day(-12), amount: 1800, category: "שיווק ופרסום", supplier: "קמפיין לדוגמה" },
      { id: "x3", date: day(-3), amount: 650, category: "רכב ודלק", supplier: "" },
    ],
    docs: [],
    settings: [{ id: "main", business_name: "רבר הפקות", owner_name: "גל", whatsapp_mode: "link", vat_rate: 18, contact_phone: "050-0000000",
      calendar_cats: JSON.stringify([{ id: "k_tour", label: "סיור באולם", color: "blue" }, { id: "k_team", label: "צוות", color: "gray" }]) }],
    members: DEMO_MEMBERS,
    event_plans: [
      {
        id: "l3",
        // גאנט לדוגמה (בהדגמה אין חיבור לשיטס; במערכת האמיתית נקרא מלשונית "גאנט" בתיק האירוע)
        gantt: JSON.stringify({
          at: at(0, 9),
          tab: "גאנט",
          items: [
            { title: "חתימת חוזה מול חברת ההפקה + מקדמה", status: "done", note: "מיידי" },
            { title: "סגירת לוקיישן", status: "done", note: "ראשוני" },
            { title: "הכנת אקסל מוזמנים", status: "done", due: day(-50) },
            { title: "פגישת תכנון ובניית אירוע - הצגת הספקים הרלוונטים", status: "done", due: day(-35) },
            { title: "סגירת שאר הספקים המשניים", status: "doing", due: day(-3) },
            { title: "סגירת לינה לזוג ליום לפני\\+אחרי", status: "na", due: day(-3) },
            { title: "פגישה ראשונית עם מעצבת", status: "todo", due: day(2) },
            { title: "יום טעימות", status: "todo", due: day(6) },
            { title: "פגישת תפריט מוסיקלי עם הדי ג'יי", status: "todo", due: day(9) },
            { title: "התחלת שיחות ואסמסים לאישור הגעה", status: "todo", due: day(12) },
            { title: "פגישת ליין אפ לאירוע - הפקה", status: "todo", due: day(15) },
            { title: "הושבה", status: "todo", due: day(18), note: 'ע"י הזוג', couple: true },
            { title: "תיק אישי", status: "todo", due: day(19), note: 'ע"י הזוג', couple: true },
          ],
        }),
        // קבצים נפרדים מהדרייב (אירועים ישנים: גיליון לכל סוג). רק הצוות רואה
        drive_files: JSON.stringify([
          { kind: "expenses", url: "https://docs.google.com/spreadsheets/d/1DemoExpensesFileDemoExpensesFile0001/edit", title: "טבלת הוצאות חתונה שירן ועומר" },
          { kind: "guests", url: "https://docs.google.com/spreadsheets/d/1DemoGuestsFileDemoGuestsFileDemo0001/edit", title: "רשימת מוזמנים שירן ועומר" },
          { kind: "venues", url: "https://docs.google.com/spreadsheets/d/1DemoVenuesFileDemoVenuesFileDemo0001/edit", title: "השוואת אולמות שירן ועומר" },
        ]),
        timeline: JSON.stringify([
          { id: "t1", time: "16:00", title: "הגעת ספקים והקמה", who: "גל", show_client: false },
          { id: "t2", time: "18:30", title: "צילומי זוג ומשפחה", who: "צלם" },
          { id: "t3", time: "19:30", title: "קבלת פנים", who: "אולם" },
          { id: "t4", time: "21:00", title: "חופה", who: "רב · גל" },
          { id: "t5", time: "21:30", title: "כניסה לאולם וריקוד ראשון", who: "DJ" },
          { id: "t6", time: "22:00", title: "מנה ראשונה", who: "קייטרינג" },
          { id: "t7", time: "22:45", title: "רחבת ריקודים", who: "DJ" },
          { id: "t8", time: "00:30", title: "סיום ופירוק", who: "גל", show_client: false },
        ]),
        suppliers: JSON.stringify([
          { id: "s1", category: "venue", role: "אולם וקייטרינג", name: "אולם הגן", phone: "050-0000014", confirmed: true, show_client: true, arrival_time: "15:30", arrival_note: "כניסת ספקים מהחניה האחורית" },
          { id: "s2", category: "photo", role: "צילום", name: "סטודיו לדוגמה", phone: "050-0000011", confirmed: true, show_client: true, supplier_id: "sp2", contract_url: "https://example.com/contract-shiran-omer.pdf", contract_note: "מקדמה 30%", arrival_time: "17:00", arrival_note: "חדר ההתארגנות של הכלה" },
          { id: "s3", category: "dj", role: "DJ", name: "די ג'יי לדוגמה", phone: "050-0000010", confirmed: true, show_client: true, arrival_time: "18:00" },
          { id: "s4", category: "light", role: "תאורה והגברה", name: "תאורה והגברה", phone: "050-0000012", confirmed: false, show_client: false },
          { id: "s5", category: "other", role: "איפור ושיער", name: "מירב איפור ושיער", phone: "050-0000015", confirmed: false, show_client: true, includes: "איפור כלה ושיער, פגישת ניסיון ותיקונים לאורך הערב", client_price: "₪3,200" },
        ]),
        checklist: JSON.stringify({ contract: true, deposit: true, meeting: true, suppliers: false, venue: true }),
        extra_checks: JSON.stringify(["c_demo1", "c_demo2"]),
        check_meta: JSON.stringify({
          items: {
            suppliers: { due: day(-2), note: "התאורה עוד לא אישרה. לחזור אליהם עד סוף השבוע" },
            timeline: { due: day(10) },
            venue: { note: "האולם מבקש הגעת ספקים לא לפני 16:00" },
            "x:c_demo1": { label: "הזמנת שאטלים לאורחים", due: day(7) },
            invoice: { section: "after" },
            "x:c_demo2": { label: "החזרת ציוד מהאולם", section: "after", due: day(21) },
          },
        }),
        contact_name: "אמא של הכלה",
        contact_phone: "050-0000013",
        requests: "בלי עשן כבד · הפתעה לחתן ברחבה אחרי הריקוד הראשון",
        contract_status: "signed",
        internal_notes: "לתאם הכל דרך הכלה. האולם מבקש הגעת ספקים לא לפני 16:00.",
        suggested_suppliers: JSON.stringify(["sp2", "sp5", "sp6"]),
        portal_token: "demo-shiran-omer-xxxxxxxxxxxxxxx",
        portal_enabled: true,
        portal_code: "482913",
        portal_code_ver: 0,
        client_tasks_rev: 0,
        client_tasks: JSON.stringify([
          { id: "k1", title: "אישורי הגעה מהמוזמנים", owner: "both", category: "guests", status: "on_it", start: day(-8), done: false, section: "before", order: 0 },
          { id: "k2", title: "פתיחת תיק ברבנות", owner: "b", category: "rabbinate", status: "todo", start: day(-9), note: "להביא תעודות זהות + אישור רווקות", done: false, section: "before", order: 1 },
          { id: "k3", title: "מדידה אחרונה לשמלה", owner: "a", category: "outfit", status: "todo", start: day(3), done: false, section: "before", order: 2 },
          { id: "k4", title: "סידורי ישיבה", owner: "none", category: "guests", status: "todo", start: day(10), done: false, section: "before", order: 3 },
          { id: "k5", title: "בחירת חליפה", owner: "b", category: "outfit", status: "doing", start: day(-20), done: false, section: "before", order: 4 },
          { id: "k6", title: "הכנת רשימת מוזמנים", owner: "both", category: "guests", status: "todo", start: day(-130), done: true, section: "before", order: 5 },
          { id: "k7", title: "רכישת טבעות", owner: "both", category: "rings", status: "todo", start: day(-70), done: true, section: "before", order: 6 },
          { id: "k8", title: "בחירת שמלה", owner: "a", category: "outfit", status: "todo", start: day(-100), done: true, section: "before", order: 7 },
          { id: "k9", title: "הודעות תודה לאורחים", owner: "both", category: "after", status: "todo", start: day(23), done: false, section: "after", order: 8 },
          { id: "k10", title: "בחירת תמונות לאלבום", owner: "a", category: "after", status: "todo", start: day(34), done: false, section: "after", order: 9 },
        ]),
      },
      {
        id: "l4",
        timeline: JSON.stringify([
          { id: "n1", time: "19:00", title: "קבלת פנים", show_client: true },
          { id: "n2", time: "20:30", title: "חופה", show_client: true },
        ]),
        portal_token: "demo-noa-itay-xxxxxxxxxxxxxxxxxx",
        portal_enabled: true,
        portal_code: "315720",
        portal_code_ver: 0,
        portal_sections: JSON.stringify({ timeline: true, details: true }),
        portal_seen_at: at(-3, 21, 15),
      },
      {
        id: "l5",
        portal_token: "demo-michal-daniel-xxxxxxxxxxxxx",
        portal_enabled: false,
        portal_code: "640218",
        portal_code_ver: 1,
        portal_sections: "{}",
      },
    ],
  };
}

const M = (p: Partial<Member> & Pick<Member, "id" | "name" | "role">): Member => ({
  can_prices: false, can_finance: false, can_admin_mode: false, can_vault: false, can_delete: false, can_templates: false, active: true, has_pin: true, ...p,
});
/** קודים בדמו: גל 1111 · ליאל 2222 · ארד 3333 · ספיר 4444 · נועה 5555 (צוות בלי הרשאות מיוחדות) */
export const DEMO_MEMBERS: Member[] = [
  M({ id: "m-gal", name: "גל", title: "בעלים", phone: "050-0000101", role: "admin", pin: "1111" }),
  M({ id: "m-liel", name: "ליאל", title: "בעלים", phone: "050-0000102", role: "admin", pin: "2222" }),
  M({ id: "m-arad", name: "ארד", title: "עוזר ומנהל תפעול · חזרה ללקוחות", phone: "050-0000103", role: "team", can_prices: true, can_admin_mode: true, can_templates: true, can_portal: true, pin: "3333" }),
  M({ id: "m-sapir", name: "ספיר", title: "מזכירה", phone: "050-0000104", role: "team", can_prices: true, can_admin_mode: true, pin: "4444" }),
  M({ id: "m-noa", name: "נועה", title: "צוות", phone: "050-0000105", role: "team", pin: "5555" }),
];

export function emptyDB(): DB {
  return {
    leads: [], activities: [], calendar_items: [], suppliers: [], tasks: [], files: [], guests: [], templates: DEFAULT_TEMPLATES, payments: [], expenses: [], docs: [],
    settings: [{ id: "main", business_name: "רבר הפקות", owner_name: "", whatsapp_mode: "link", vat_rate: 18 }],
    members: [],
    event_plans: [],
  };
}
