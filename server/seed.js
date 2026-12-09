// Демо-наполнение при первом запуске, чтобы сайт сразу выглядел «живым».
// ВАЖНО: имена врачей и тексты — заглушки. Замените их в админ-панели.
import { q } from './db.js';
import { getSettings, setSetting } from './services.js';
import { nowISO } from './util.js';

const SERVICES = [
  ['ear', 'Консультация ЛОР-врача', 'LOR shifokori konsultatsiyasi', 'Осмотр уха, горла и носа, диагностика, план лечения — без спешки и с объяснением каждого шага.', 'Quloq, burun va tomoqni ko‘rik, tashxis va davolash rejasi — shoshilmasdan, har bir qadam tushuntiriladi.'],
  ['wave', 'Проверка слуха (аудиометрия)', 'Eshitishni tekshirish (audiometriya)', 'Тональная аудиометрия и тимпанометрия: узнаем, как вы слышите, и найдём причину, если что-то не так.', 'Tonal audiometriya va timpanometriya: qanday eshitishingizni aniqlaymiz va sababini topamiz.'],
  ['nose', 'Насморк, гайморит, синусит', 'Burun bitishi, gaymorit, sinusit', 'Лечение заложенности носа, синуситов и аллергического ринита — от промывания до подбора терапии.', 'Burun bitishi, sinusit va allergik rinitni davolash — yuvishdan davo tanlashgacha.'],
  ['child', 'Детский ЛОР', 'Bolalar LOR shifokori', 'Аккуратный приём для малышей: аденоиды, частые отиты, ангины. Врач умеет находить общий язык с детьми.', 'Kichkintoylar uchun ehtiyotkor qabul: adenoidlar, tez-tez otit va angina. Shifokor bolalar bilan til topishadi.'],
  ['scope', 'Эндоскопия носа и гортани', 'Burun va hiqildoq endoskopiyasi', 'Гибкая и жёсткая эндоскопия: видим то, что не видно при обычном осмотре, и показываем вам на экране.', 'Egiluvchan va qattiq endoskopiya: oddiy ko‘rikda ko‘rinmaydiganini ko‘ramiz va ekranda sizga ko‘rsatamiz.'],
  ['ear', 'Удаление серной пробки', 'Quloq oltingugurt tiqinini olib tashlash', 'Безопасное удаление под контролем врача. Никаких ватных палочек и самодеятельности.', 'Shifokor nazoratida xavfsiz olib tashlash. Paxta tayoqchalarsiz va o‘zboshimchalik qilmasdan.'],
  ['moon', 'Храп и ночное апноэ', 'Xurrak va tungi apnoe', 'Разберёмся, почему вы или ваш близкий храпите, и подскажем, как вернуть спокойный сон.', 'Siz yoki yaqiningiz nega xurrak otishini aniqlaymiz va tinch uyquni qaytarish yo‘lini aytamiz.'],
  ['voice', 'Голос и связки', 'Ovoz va ovoz paychalari', 'Для тех, кто работает голосом: педагогов, дикторов, певцов. Осмотр связок и рекомендации.', 'Ovoz bilan ishlaydiganlar uchun: o‘qituvchilar, diktorlar, xonandalar. Paychalarni ko‘rik va tavsiyalar.'],
];

const STAFF = [
  ['Азимов Рустам Каримович', 'Rustam Karimovich Azimov', 'Главный врач, оториноларинголог', 'Bosh shifokor, otorinolaringolog', 18, 'Основатель клиники. Верит, что к пациенту нужно относиться так, как хотелось бы, чтобы относились к твоему отцу.', 'Klinika asoschisi. Bemorga otangizga munosabatda bo‘lishlarini istagandek munosabatda bo‘lish kerak, deb hisoblaydi.'],
  ['Каримова Дилноза Алишеровна', 'Dilnoza Alisherovna Karimova', 'Детский оториноларинголог', 'Bolalar otorinolaringologi', 12, 'Работает с малышами с первых месяцев жизни. Лечит аденоиды, отиты и частые простуды.', 'Chaqaloqlar bilan hayotining dastlabki oylaridan ishlaydi. Adenoid, otit va tez-tez shamollashni davolaydi.'],
  ['Петров Андрей Сергеевич', 'Andrey Sergeyevich Petrov', 'Оториноларинголог-хирург', 'Otorinolaringolog-jarroh', 15, 'Микрохирургия носа и уха, эндоскопические операции. Всегда объясняет, когда операция действительно нужна, а когда — нет.', 'Burun va quloq mikroxirurgiyasi, endoskopik operatsiyalar. Operatsiya qachon kerak, qachon yo‘qligini doim tushuntiradi.'],
  ['Юсупова Малика Рахимовна', 'Malika Rahimovna Yusupova', 'Сурдолог-аудиолог', 'Surdolog-audiolog', 9, 'Проверка слуха у детей и взрослых, подбор слуховых аппаратов, реабилитация.', 'Bolalar va kattalarda eshitishni tekshirish, eshitish apparatlarini tanlash, reabilitatsiya.'],
  ['Ибрагимов Бахтиёр Тулкинович', 'Baxtiyor Tulkinovich Ibragimov', 'Фониатр', 'Foniatr', 11, 'Помогает вернуть голос после перенапряжения и болезней, работает с педагогами и артистами.', 'Ortiqcha zo‘riqish va kasalliklardan so‘ng ovozni tiklashga yordam beradi, o‘qituvchilar va san’atkorlar bilan ishlaydi.'],
  ['Соколова Елена Викторовна', 'Yelena Viktorovna Sokolova', 'Оториноларинголог, эндоскопист', 'Otorinolaringolog, endoskopist', 8, 'Диагностика с помощью эндоскопии, лечение синуситов и аллергических ринитов.', 'Endoskopiya yordamida diagnostika, sinusit va allergik rinitlarni davolash.'],
];

const NEWS = [
  {
    title_ru: 'OTA LOR CLINIC открывает двери: ЛОР-помощь с отцовской заботой',
    title_uz: 'OTA LOR CLINIC eshiklarini ochdi: otalarcha g‘amxo‘rlik bilan LOR yordami',
    excerpt_ru: 'Почему «ота» — это «отец», при чём тут «ото-» и что мы обещаем каждому пациенту.',
    excerpt_uz: '«Ota» so‘zi nimani anglatadi, «oto-» bilan nima aloqasi bor va har bir bemorga nimani va’da qilamiz.',
    body_ru: 'Название нашей клиники — это три смысла в одном слове.\n\n**Ота** по-узбекски — «отец». Так мы хотим относиться к каждому: внимательно, терпеливо и по-честному.\n\n**Ото-** — греческий корень «ухо», с которого начинается слово «отоларингология».\n\n**ЛОР** — наша профессия: ухо, горло, нос.\n\n## Что мы обещаем\n\n- Объяснять диагноз простым языком\n- Не назначать лишнего\n- Принимать по записи, без очередей в коридоре\n- Отвечать на ваши вопросы онлайн',
    body_uz: 'Klinikamiz nomi — bir so‘zda uchta ma’no.\n\n**Ota** — oilaning tayanchi, g‘amxo‘r va ishonchli inson. Biz har bir insonga shunday munosabatda bo‘lmoqchimiz: e’tiborli, sabr-toqatli va halol.\n\n**Oto-** — yunoncha «quloq» ildizi, «otolaringologiya» so‘zi shundan boshlanadi.\n\n**LOR** — bizning kasbimiz: quloq, tomoq, burun.\n\n## Nimani va’da qilamiz\n\n- Tashxisni oddiy tilda tushuntirish\n- Keraksiz narsa buyurmaslik\n- Navbatsiz, yozilish bo‘yicha qabul qilish\n- Savollaringizga onlayn javob berish',
    days: 2,
  },
  {
    title_ru: 'Когда ребёнка стоит показать ЛОРу: 7 признаков',
    title_uz: 'Bolani qachon LOR shifokoriga ko‘rsatish kerak: 7 belgi',
    excerpt_ru: 'Храп, дыхание ртом, частые отиты — что нельзя «переждать».',
    excerpt_uz: 'Xurrak, og‘iz bilan nafas olish, tez-tez otit — nimani «kutib bo‘lmaydi».',
    body_ru: 'Не каждый насморк требует визита к врачу, но есть сигналы, которые лучше не откладывать:\n\n- ребёнок дышит ртом, особенно во сне\n- храпит или «посапывает» каждую ночь\n- часто болеют уши (3 и более раза за год)\n- плохо реагирует на тихие звуки, переспрашивает\n- заложенность носа держится дольше 10 дней\n- боль в горле повторяется много раз за сезон\n- из уха появились выделения\n\nЕсли узнали несколько пунктов — запишитесь на консультацию. Это не заменяет очного осмотра: при высокой температуре, сильной боли или затруднённом дыхании обращайтесь за неотложной помощью (103).',
    body_uz: 'Har bir burun oqishi shifokorga borishni talab qilmaydi, ammo kechiktirmaslik kerak bo‘lgan belgilar bor:\n\n- bola og‘zi bilan nafas oladi, ayniqsa uyquda\n- har kecha xurrak otadi\n- quloqlari tez-tez og‘riydi (yiliga 3 va undan ko‘p marta)\n- past ovozlarga sust javob beradi, qayta so‘raydi\n- burun bitishi 10 kundan ortiq davom etadi\n- tomoq og‘rig‘i mavsumda ko‘p takrorlanadi\n- quloqdan ajralma paydo bo‘ldi\n\nBir nechtasini tanisangiz — konsultatsiyaga yoziling. Bu yuzma-yuz ko‘rikni almashtirmaydi: yuqori harorat, kuchli og‘riq yoki nafas qiyinlashganda shoshilinch yordamga murojaat qiling (103).',
    days: 9,
  },
  {
    title_ru: 'Почему не стоит чистить уши ватными палочками',
    title_uz: 'Nega quloqni paxta tayoqchalari bilan tozalamaslik kerak',
    excerpt_ru: 'Сера — не грязь, а защита. Что делать, если уши всё-таки «заложило».',
    excerpt_uz: 'Oltingugurt — kir emas, himoya. Quloq bitib qolsa nima qilish kerak.',
    body_ru: 'Ушная сера защищает кожу слухового прохода от пыли, бактерий и влаги. В норме ухо очищается само: сера постепенно выходит наружу.\n\nВатная палочка чаще **проталкивает** серу вглубь и уплотняет её, формируя пробку. Кроме того, можно повредить кожу прохода или барабанную перепонку.\n\n## Как правильно\n\n- мойте только наружную часть уха\n- не используйте острые предметы и свечи\n- при чувстве заложенности, боли или снижении слуха — к врачу\n\nСерную пробку безопасно удаляет врач за несколько минут.',
    body_uz: 'Quloq oltingugurti eshitish yo‘li terisini chang, bakteriya va namlikdan himoya qiladi. Odatda quloq o‘zi tozalanadi: oltingugurt asta-sekin tashqariga chiqadi.\n\nPaxta tayoqchasi ko‘pincha oltingugurtni chuqurroq **itaradi** va quyuqlashtirib, tiqin hosil qiladi. Bundan tashqari, yo‘l terisi yoki quloq pardasini shikastlash mumkin.\n\n## To‘g‘risi\n\n- faqat quloqning tashqi qismini yuving\n- o‘tkir buyumlar va shamlardan foydalanmang\n- quloq bitganda, og‘riganda yoki eshitish pasayganda — shifokorga\n\nOltingugurt tiqinini shifokor bir necha daqiqada xavfsiz olib tashlaydi.',
    days: 16,
  },
];

export function seedIfEmpty() {
  if (getSettings().seeded === '1') return;
  const ts = nowISO();
  q.tx(() => {
    if (!q.get('SELECT COUNT(*) c FROM services').c) {
      SERVICES.forEach((s, i) => q.run('INSERT INTO services(icon,name_ru,name_uz,desc_ru,desc_uz,sort,created_at) VALUES(?,?,?,?,?,?,?)', s[0], s[1], s[2], s[3], s[4], (i + 1) * 10, ts));
    }
    if (!q.get('SELECT COUNT(*) c FROM staff').c) {
      STAFF.forEach((s, i) => q.run('INSERT INTO staff(name_ru,name_uz,position_ru,position_uz,experience,bio_ru,bio_uz,sort,created_at) VALUES(?,?,?,?,?,?,?,?,?)', s[0], s[1], s[2], s[3], s[4], s[5], s[6], (i + 1) * 10, ts));
    }
    if (!q.get('SELECT COUNT(*) c FROM news').c) {
      NEWS.forEach((n, i) => {
        const at = new Date(Date.now() - n.days * 864e5).toISOString();
        const slug = ['ota-lor-clinic-otkryvaet-dveri', 'kogda-rebenka-pokazat-loru', 'ne-chistite-ushi-vatnymi-palochkami'][i];
        q.run('INSERT INTO news(slug,title_ru,title_uz,excerpt_ru,excerpt_uz,body_ru,body_uz,published_at,created_at) VALUES(?,?,?,?,?,?,?,?,?)', slug, n.title_ru, n.title_uz, n.excerpt_ru, n.excerpt_uz, n.body_ru, n.body_uz, at, at);
      });
    }
    setSetting('seeded', '1');
  });
  console.log('[seed] добавлены демо-услуги, врачи и новости — замените их в админ-панели.');
}
