import type { Question } from './model';
import metadataRows from './catalog-extra.json';

/** A public, question-independent index. It contains no question IDs or answer keys. */
export interface AnswerOption {
  id: string;
  kind: 'song' | 'film' | 'game';
  title: string;
  artist?: string;
  aliases?: string[];
}

export function normalizeAnswer(value: string): string {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase('ru').replace(/ё/g, 'е')
    .replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
}

const roman: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'i',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
  х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};
const transliterate = (value: string) => normalizeAnswer(value).replace(/[а-яё]/g, character => roman[character] || character);
const slug = (value: string) => transliterate(value).replace(/\s+/g, '-');

// Titles are paired with the recording artist so covers and namesakes remain separate choices.
const songRows = `
Happy New Year|ABBA|Хэппи Нью Йеар;С Новым годом
Новогодняя|Дискотека Авария|Новый год к нам мчится
Новогодняя|Верка Сердючка
Last Christmas|Wham!|Ласт Кристмас
Last Christmas|Ariana Grande
All I Want for Christmas Is You|Mariah Carey|All I Want for Christmas;Ол ай вонт фор Кристмас
Jingle Bell Rock|Bobby Helms|Джингл Белл Рок
Let It Snow!|Frank Sinatra|Let It Snow;Лет ит сноу
Let It Snow!|Dean Martin
Jingle Bells|Frank Sinatra|Джингл Беллс
Feliz Navidad|José Feliciano|Фелис Навидад
Santa Tell Me|Ariana Grande
Rockin’ Around the Christmas Tree|Brenda Lee
Driving Home for Christmas|Chris Rea
It’s Beginning to Look a Lot Like Christmas|Michael Bublé
Wonderful Christmastime|Paul McCartney
В лесу родилась ёлочка|Детский хор
Кабы не было зимы|Валентина Толкунова
Три белых коня|Лариса Долина
Пять минут|Людмила Гурченко
Расскажи, Снегурочка|Клара Румянова и Анатолий Папанов
Песенка о медведях|Аида Ведищева
Axel F|Crazy Frog|Крейзи Фрог
Dragostea Din Tei|O-Zone|Майя-хи;Нума Нума
18 мне уже|Руки Вверх!|Восемнадцать мне уже
Крошка моя|Руки Вверх!
Он тебя целует|Руки Вверх!
Алёшка|Руки Вверх!
Numb|Linkin Park|Намб
In the End|Linkin Park
What I’ve Done|Linkin Park
Party Rock Anthem|LMFAO|Party Rock
Sexy and I Know It|LMFAO
Gangnam Style|PSY|Гангнам Стайл
I Gotta Feeling|The Black Eyed Peas|I Got a Feeling;Ай гот э филинг
Where Is the Love?|The Black Eyed Peas
Pump It|The Black Eyed Peas
Малый повзрослел|Макс Корж
Небо поможет нам|Макс Корж
Мотылёк|Макс Корж
Take On Me|a-ha|Тейк он ми
Toxic|Britney Spears|Токсик
…Baby One More Time|Britney Spears|Baby One More Time
Oops!… I Did It Again|Britney Spears
Get Lucky|Daft Punk|Гет Лаки
One More Time|Daft Punk
Harder, Better, Faster, Stronger|Daft Punk
Don’t Stop Me Now|Queen|Донт стоп ми нау
We Will Rock You|Queen
We Are the Champions|Queen
Bohemian Rhapsody|Queen
Another One Bites the Dust|Queen
Wake Me Up|Avicii
Wake Me Up|Aloe Blacc
Wake Me Up Before You Go-Go|Wham!
The Nights|Avicii
Levels|Avicii
Hey Brother|Avicii
Poker Face|Lady Gaga|Покер Фейс
Bad Romance|Lady Gaga
Just Dance|Lady Gaga
Shallow|Lady Gaga и Bradley Cooper
Нас не догонят|t.A.T.u.
Я сошла с ума|t.A.T.u.
All the Things She Said|t.A.T.u.
Umbrella|Rihanna|Амбрелла
Diamonds|Rihanna
We Found Love|Rihanna и Calvin Harris
Don’t Stop the Music|Rihanna
The Final Countdown|Europe|Final Countdown
Billie Jean|Michael Jackson|Билли Джин
Beat It|Michael Jackson
Thriller|Michael Jackson
Smooth Criminal|Michael Jackson
Black or White|Michael Jackson
Dancing Queen|ABBA
Mamma Mia|ABBA
Gimme! Gimme! Gimme!|ABBA
The Winner Takes It All|ABBA
Never Gonna Give You Up|Rick Astley
Africa|Toto
Sweet Dreams (Are Made of This)|Eurythmics
Sweet Child o’ Mine|Guns N’ Roses
Smells Like Teen Spirit|Nirvana
Come as You Are|Nirvana
Seven Nation Army|The White Stripes
It’s My Life|Bon Jovi
Livin’ on a Prayer|Bon Jovi
Wonderwall|Oasis
Song 2|Blur
Every Breath You Take|The Police
Eye of the Tiger|Survivor
I Will Survive|Gloria Gaynor
I Will Always Love You|Whitney Houston
I Wanna Dance with Somebody|Whitney Houston
My Heart Will Go On|Céline Dion
Believe|Cher
What Is Love|Haddaway
Blue (Da Ba Dee)|Eiffel 65
Barbie Girl|Aqua
Freed from Desire|Gala
Scatman|Scatman John
Around the World (La La La La La)|ATC
Macarena|Los del Río
Bailando|Enrique Iglesias
Despacito|Luis Fonsi и Daddy Yankee
Shape of You|Ed Sheeran
Perfect|Ed Sheeran
Rolling in the Deep|Adele
Someone Like You|Adele
Hello|Adele
Hello|Lionel Richie
Hello|Ice Cube
Skyfall|Adele
Chandelier|Sia
Cheap Thrills|Sia
Unstoppable|Sia
Happy|Pharrell Williams
Uptown Funk|Mark Ronson и Bruno Mars
Locked Out of Heaven|Bruno Mars
Just the Way You Are|Bruno Mars
Counting Stars|OneRepublic
Apologize|OneRepublic
Radioactive|Imagine Dragons
Believer|Imagine Dragons
Thunder|Imagine Dragons
Demons|Imagine Dragons
Bad Guy|Billie Eilish
Lovely|Billie Eilish и Khalid
Blinding Lights|The Weeknd
Starboy|The Weeknd
Save Your Tears|The Weeknd
Somebody That I Used to Know|Gotye и Kimbra
Somebody to Love|Queen
Somebody to Love|Jefferson Airplane
Call Me Maybe|Carly Rae Jepsen
Firework|Katy Perry
Roar|Katy Perry
Dark Horse|Katy Perry
Waka Waka|Shakira
Hips Don’t Lie|Shakira
Whenever, Wherever|Shakira
Viva la Vida|Coldplay
The Scientist|Coldplay
Yellow|Coldplay
Clocks|Coldplay
Feel Good Inc.|Gorillaz
Clint Eastwood|Gorillaz
Feel|Robbie Williams
Angels|Robbie Williams
Let Me Entertain You|Robbie Williams
Beggin’|Måneskin
Beggin’|Madcon
Murder on the Dancefloor|Sophie Ellis-Bextor
Dance Monkey|Tones and I
Flowers|Miley Cyrus
Wrecking Ball|Miley Cyrus
Shake It Off|Taylor Swift
Blank Space|Taylor Swift
Anti-Hero|Taylor Swift
Espresso|Sabrina Carpenter
Группа крови|Кино
Звезда по имени Солнце|Кино
Кукушка|Кино
Кукушка|Полина Гагарина
Пачка сигарет|Кино
Перемен!|Кино
Всё идёт по плану|Гражданская Оборона
Конь|Любэ
Атас|Любэ
Позови меня тихо по имени|Любэ
Я свободен|Кипелов
Беспечный ангел|Ария
Штиль|Ария
Лесник|Король и Шут
Кукла колдуна|Король и Шут
Прыгну со скалы|Король и Шут
Мой рок-н-ролл|Би-2 и Чичерина
Полковнику никто не пишет|Би-2
Серебро|Би-2
Владивосток 2000|Мумий Тролль
Утекай|Мумий Тролль
Медведица|Мумий Тролль
Выхода нет|Сплин
Моё сердце|Сплин
Орбит без сахара|Сплин
Батарейка|Жуки
Всё, что тебя касается|Звери
Районы-кварталы|Звери
До скорой встречи!|Звери
Режиссёр|Градусы
Голая|Градусы
Рюмка водки на столе|Григорий Лепс
Самый лучший день|Григорий Лепс
Знаешь ли ты|МакSим
Мой рай|МакSим
Ветром стать|МакSим
Всё для тебя|Стас Михайлов
Бухгалтер|Комбинация
American Boy|Комбинация
Два кусочека колбаски|Комбинация
Белые розы|Ласковый май
Седая ночь|Юрий Шатунов
Зима-холода|Андрей Губин
Мальчик-бродяга|Андрей Губин
Девочка моя синеглазая|Женя Белоусов
Ясный мой свет|Татьяна Буланова
Нежность|Майя Кристалинская
Нежность|МакSим
Младший лейтенант|Ирина Аллегрова
Угонщица|Ирина Аллегрова
Миллион алых роз|Алла Пугачёва
Позови меня с собой|Алла Пугачёва
Арлекино|Алла Пугачёва
Снег|Филипп Киркоров
Цвет настроения синий|Филипп Киркоров
О боже, какой мужчина!|Натали
Ветер с моря дул|Натали
На Титанике|Лолита
Ориентация — север|Лолита
Тополиный пух|Иванушки International
Тучи|Иванушки International
Кукла|Иванушки International
Люби меня, люби|Отпетые мошенники
Девочка по городу|Бутусов и Ю-Питер
Невеста|Глюкоза
Снег идёт|Глюкоза
Невеста|Мумий Тролль
Невеста|Егор Крид
Чумачечая весна|Потап и Настя
На стиле|Время и Стекло
Имя 505|Время и Стекло
Ты не такой|Юлианна Караулова
Медуза|MATRANG
Розовое вино|Элджей и Feduk
Минимал|Элджей
Экспонат|Ленинград
В Питере — пить|Ленинград
WWW|Ленинград
Невозможное возможно|Дима Билан
Believe|Дима Билан
Нас бьют — мы летаем|Полина Гагарина
Спектакль окончен|Полина Гагарина
Попытка № 5|ВИА Гра
Бриллианты|ВИА Гра
Океан и три реки|ВИА Гра и Валерий Меладзе
Красиво|Валерий Меладзе
Салют, Вера!|Валерий Меладзе
Небеса|Валерий Меладзе
Тает лёд|Грибы|Между нами тает лёд
Ничего на свете лучше нету|Олег Анофриев
Пусть бегут неуклюже|Владимир Ферапонтов
Чунга-Чанга|Анатолий Горохов и Аида Ведищева
Let It Go|Idina Menzel|Отпусти и забудь
You’ve Got a Friend in Me|Randy Newman
I Like to Move It|Reel 2 Real
I’m a Believer|Smash Mouth
All Star|Smash Mouth
Ghostbusters|Ray Parker Jr.
Stayin’ Alive|Bee Gees
Night Fever|Bee Gees
September|Earth, Wind & Fire
Never Enough|Loren Allred
This Is Me|Keala Settle
City of Stars|Ryan Gosling и Emma Stone
`;

const filmRows = `
Один дома|Home Alone
Один дома 2: Затерянный в Нью-Йорке|Home Alone 2;Один дома 2
Гарри Поттер|Harry Potter;Гарри Поттер и философский камень;Harry Potter and the Philosopher’s Stone
Гарри Поттер и Тайная комната|Harry Potter and the Chamber of Secrets
Гарри Поттер и узник Азкабана|Harry Potter and the Prisoner of Azkaban
Пираты Карибского моря|Pirates of the Caribbean;Пираты;Проклятие Чёрной жемчужины
Шрек|Shrek;Шрэк
Брат 2|Брат-2;Второй Брат
Брат|
Интерстеллар|Interstellar
Ирония судьбы, или С лёгким паром!|Ирония судьбы;С лёгким паром
Зима в Простоквашино|Простоквашино
Трое из Простоквашино|
Иван Васильевич меняет профессию|Иван Васильевич
Мадагаскар|Madagascar
Бриллиантовая рука|Бриллиантовая
Властелин колец: Братство кольца|The Fellowship of the Ring;Братство кольца
Властелин колец|The Lord of the Rings;Lord of the Rings
Властелин колец: Две крепости|The Two Towers;Две крепости
Властелин колец: Возвращение короля|The Return of the King;Возвращение короля
Звёздные войны|Star Wars;Звездные войны
Том и Джерри|Tom and Jerry
Терминатор 2: Судный день|Terminator 2;Терминатор 2;Терминатор;Judgment Day
Титаник|Titanic
Такси|Taxi
Миссия невыполнима|Mission: Impossible;Миссия невыполнимая
Холодное сердце|Frozen
Холодное сердце 2|Frozen 2
Назад в будущее|Back to the Future
Уэнсдэй|Wednesday;Уэнсдей
Гадкий я|Despicable Me
Миньоны|Minions
Гарри Поттер и Кубок огня|Harry Potter and the Goblet of Fire
Фантастические твари и где они обитают|Fantastic Beasts and Where to Find Them
Хоббит: Нежданное путешествие|The Hobbit;Хоббит
Хроники Нарнии: Лев, колдунья и волшебный шкаф|The Chronicles of Narnia;Хроники Нарнии
Аватар|Avatar
Аватар: Путь воды|Avatar: The Way of Water
Стражи Галактики|Guardians of the Galaxy
Мстители|The Avengers;Avengers
Мстители: Финал|Avengers: Endgame
Железный человек|Iron Man
Человек-паук|Spider-Man;Spiderman
Человек-паук: Через вселенные|Spider-Man: Into the Spider-Verse
Доктор Стрэндж|Doctor Strange
Тор|Thor
Дэдпул|Deadpool
Логан|Logan
Люди Икс|X-Men
Бэтмен|Batman
Тёмный рыцарь|The Dark Knight
Джокер|Joker
Супермен|Superman
Матрица|The Matrix
Начало|Inception
Довод|Tenet
Престиж|The Prestige
Дюнкерк|Dunkirk
Оппенгеймер|Oppenheimer
Дюна|Dune
Бегущий по лезвию 2049|Blade Runner 2049
Безумный Макс: Дорога ярости|Mad Max: Fury Road
Пятый элемент|The Fifth Element
Люди в чёрном|Men in Black
Охотники за привидениями|Ghostbusters
Парк юрского периода|Jurassic Park
Мир юрского периода|Jurassic World
Чужой|Alien
Хищник|Predator
Трансформеры|Transformers
Трон: Наследие|Tron: Legacy
Робокоп|RoboCop
Гладиатор|Gladiator
Троя|Troy
300 спартанцев|300
Храброе сердце|Braveheart
Побег из Шоушенка|The Shawshank Redemption
Зелёная миля|The Green Mile
Форрест Гамп|Forrest Gump
Бойцовский клуб|Fight Club
Криминальное чтиво|Pulp Fiction
Большой куш|Snatch
Карты, деньги, два ствола|Lock, Stock and Two Smoking Barrels
Крёстный отец|The Godfather
Лицо со шрамом|Scarface
Леон|Léon;Leon;The Professional
Семь|Se7en;Seven
Остров проклятых|Shutter Island
Отступники|The Departed
Поймай меня, если сможешь|Catch Me If You Can
Волк с Уолл-стрит|The Wolf of Wall Street
Социальная сеть|The Social Network
Одержимость|Whiplash
Ла-Ла Ленд|La La Land
Величайший шоумен|The Greatest Showman
Реальная любовь|Love Actually
Дневник Бриджит Джонс|Bridget Jones’s Diary
Отпуск по обмену|The Holiday
Красотка|Pretty Woman
Амели|Amélie;Amelie
1+1|Intouchables;Неприкасаемые
Достучаться до небес|Knockin’ on Heaven’s Door
День сурка|Groundhog Day
Шоу Трумана|The Truman Show
Маска|The Mask
Эйс Вентура|Ace Ventura
Брюс Всемогущий|Bruce Almighty
Всегда говори «Да»|Yes Man
Мальчишник в Вегасе|The Hangover
Американский пирог|American Pie
Очень страшное кино|Scary Movie
Знакомство с родителями|Meet the Parents
Джуманджи|Jumanji
Ночь в музее|Night at the Museum
Чарли и шоколадная фабрика|Charlie and the Chocolate Factory
Битлджус|Beetlejuice
Эдвард Руки-ножницы|Edward Scissorhands
Семейка Аддамс|The Addams Family
Кошмар перед Рождеством|The Nightmare Before Christmas
Гринч — похититель Рождества|How the Grinch Stole Christmas;Гринч
Гринч|The Grinch
Полярный экспресс|The Polar Express
Рождественская история|A Christmas Carol
Плохой Санта|Bad Santa
Эльф|Elf
Клаус|Klaus
Ёлки|Елки
Карнавальная ночь|
Морозко|
Чародеи|
Операция «Ы» и другие приключения Шурика|Операция Ы;Приключения Шурика
Кавказская пленница, или Новые приключения Шурика|Кавказская пленница
Джентльмены удачи|
Любовь и голуби|
Москва слезам не верит|
Служебный роман|
Кин-дза-дза!|Кин дза дза
Добро пожаловать, или Посторонним вход воспрещён|Добро пожаловать
Берегись автомобиля|
Курьер|
Особенности национальной охоты|
Бумер|
День выборов|
День радио|
О чём говорят мужчины|
Стиляги|
Легенда № 17|Легенда 17
Движение вверх|
Холоп|
Чебурашка|
Король Лев|The Lion King
История игрушек|Toy Story
Корпорация монстров|Monsters, Inc.;Monsters Inc
Университет монстров|Monsters University
В поисках Немо|Finding Nemo
В поисках Дори|Finding Dory
Суперсемейка|The Incredibles
Тачки|Cars
Рататуй|Ratatouille
ВАЛЛ-И|WALL-E;Валли;Валл И
Вверх|Up
Головоломка|Inside Out
Тайна Коко|Coco
Душа|Soul
Лука|Luca
Элементарно|Elemental
Рапунцель: Запутанная история|Tangled;Рапунцель
Моана|Moana
Зверополис|Zootopia
Красавица и Чудовище|Beauty and the Beast
Аладдин|Aladdin
Русалочка|The Little Mermaid
Мулан|Mulan
Лило и Стич|Lilo & Stitch
Ледниковый период|Ice Age
Кунг-фу Панда|Kung Fu Panda
Как приручить дракона|How to Train Your Dragon
Рио|Rio
Семейка Крудс|The Croods
Монстры на каникулах|Hotel Transylvania
Мегамозг|Megamind
Кот в сапогах|Puss in Boots
Тайная жизнь домашних животных|The Secret Life of Pets
Зверопой|Sing
Бременские музыканты|
Ну, погоди!|Ну погоди
Винни-Пух|Винни Пух;Winnie the Pooh
Чип и Дейл спешат на помощь|Chip ’n Dale: Rescue Rangers;Чип и Дейл
Утиные истории|DuckTales
Скуби-Ду|Scooby-Doo
Гравити Фолз|Gravity Falls
Время приключений|Adventure Time
Рик и Морти|Rick and Morty
Симпсоны|The Simpsons
Футурама|Futurama
Губка Боб Квадратные Штаны|SpongeBob SquarePants;Спанч Боб
Покемон|Pokémon;Pokemon
Наруто|Naruto
Тетрадь смерти|Death Note
Унесённые призраками|Spirited Away
Ходячий замок|Howl’s Moving Castle
Мой сосед Тоторо|My Neighbor Totoro
Атака титанов|Attack on Titan
Игра престолов|Game of Thrones
Дом Дракона|House of the Dragon
Очень странные дела|Stranger Things
Во все тяжкие|Breaking Bad
Лучше звоните Солу|Better Call Saul
Друзья|Friends
Как я встретил вашу маму|How I Met Your Mother
Теория большого взрыва|The Big Bang Theory
Шерлок|Sherlock
Доктор Хаус|House M.D.;House
Офис|The Office
Бумажный дом|La Casa de Papel;Money Heist
Игра в кальмара|Squid Game
Ведьмак|The Witcher
Мандалорец|The Mandalorian
Последние из нас|The Last of Us
Пацаны|The Boys
Сверхъестественное|Supernatural
Доктор Кто|Doctor Who
Клиника|Scrubs
Острые козырьки|Peaky Blinders
`;

const gameRows = `
Minecraft|Майнкрафт
Super Mario Bros.|Super Mario;Марио
The Legend of Zelda|Зельда
Tetris|Тетрис
Sonic the Hedgehog|Соник
Pac-Man|Пакман
Mortal Kombat|Мортал Комбат
Street Fighter|Стрит Файтер
Tekken|Теккен
Counter-Strike|CS;CS GO;Контр Страйк
Dota 2|Дота;Dota
League of Legends|Лига легенд;LOL
World of Warcraft|Варкрафт;WoW
Warcraft III|Warcraft 3
StarCraft|Старкрафт
The Elder Scrolls V: Skyrim|Skyrim;Скайрим
The Witcher 3: Wild Hunt|Ведьмак 3;The Witcher 3
Grand Theft Auto: San Andreas|GTA San Andreas;ГТА Сан Андреас
Grand Theft Auto V|GTA V;GTA 5;ГТА 5
Red Dead Redemption 2|RDR 2
Cyberpunk 2077|Киберпанк
Portal|Портал
Portal 2|Портал 2
Half-Life|Half Life;Халф Лайф
Half-Life 2|Half Life 2
Undertale|Андертейл
Deltarune|Дельтарун
Cuphead|Капхед
Stardew Valley|Стардью Вэлли
Terraria|Террария
The Sims|Симс
The Sims 4|Симс 4
Need for Speed: Underground|NFS Underground
Need for Speed: Most Wanted|NFS Most Wanted
FIFA|Фифа
Rocket League|Рокет Лига
Fortnite|Фортнайт
Among Us|Амонг Ас
Fall Guys|Фолл Гайс
Hollow Knight|Холлоу Найт
Dark Souls|Дарк Соулс
Elden Ring|Элден Ринг
DOOM|Дум
Resident Evil|Обитель зла
Silent Hill|Сайлент Хилл
Assassin’s Creed|Ассасин Крид
God of War|Бог войны
Halo|Хейло
Mass Effect|Масс Эффект
Baldur’s Gate 3|Балдурс Гейт 3
`;

function entries(rows: string, kind: AnswerOption['kind']): AnswerOption[] {
  return rows.trim().split('\n').map(row => {
    const [title, second, third] = row.split('|');
    const artist = kind === 'song' ? second : undefined;
    const aliases = (kind === 'song' ? third : second)?.split(';').filter(Boolean);
    return { id: `${kind}-${slug(artist ? `${artist} ${title}` : title)}`, kind, title, ...(artist ? { artist } : {}), ...(aliases?.length ? { aliases } : {}) };
  });
}

const identities = new Set<string>();
export const ANSWER_CATALOG: readonly AnswerOption[] = Object.freeze([
  ...entries(songRows, 'song'), ...entries(filmRows, 'film'), ...entries(gameRows, 'game'),
  ...metadataRows.map(([id, title, artist]) => ({ id, kind: 'song' as const, title, artist })),
].filter(option => {
  const identity = `${option.kind}|${normalizeAnswer(option.artist || '')}|${normalizeAnswer(option.title)}`;
  if (identities.has(identity)) return false;
  identities.add(identity); return true;
}));
const byId = new Map(ANSWER_CATALOG.map(option => [option.id, option]));
const canonicalSongNames = new Set(ANSWER_CATALOG.filter(option => option.kind === 'song').map(option => normalizeAnswer(`${option.artist} ${option.title}`)));
const songTitleCounts = new Map<string, number>();
for (const option of ANSWER_CATALOG) if (option.kind === 'song') { const title = normalizeAnswer(option.title); songTitleCounts.set(title, (songTitleCounts.get(title) || 0) + 1); }
const collator = new Intl.Collator('ru', { sensitivity: 'base', numeric: true });
export function findAnswerOption(id: string): AnswerOption | undefined { return byId.get(id); }

const indexed = ANSWER_CATALOG.map(option => {
  const terms = [option.title, option.artist || '', ...(option.aliases || [])].map(normalizeAnswer).filter(Boolean);
  if (option.artist) terms.push(normalizeAnswer(option.artist).replace(/\s+/g, ''));
  return { option, title: normalizeAnswer(option.title), terms, text: terms.join(' '), romanText: terms.map(transliterate).join(' ') };
}).sort((a, b) => collator.compare(a.option.title, b.option.title) || collator.compare(a.option.artist || '', b.option.artist || ''));

/** Searches the whole category. It never receives the current question or a correct answer. */
export function searchAnswers(query: string, kind?: AnswerOption['kind'], limit = 12): AnswerOption[] {
  const cap = Number.isFinite(limit) ? Math.max(0, Math.min(100, Math.floor(limit))) : 12;
  if (!cap) return [];
  const normalized = normalizeAnswer(query).slice(0, 120); const tokens = normalized.split(' ').filter(Boolean);
  const romanTokens = transliterate(normalized).split(' ').filter(Boolean);
  // The alphabetic index is sorted once. Six relevance buckets avoid sorting
  // thousands of matches again on every phone keystroke.
  const buckets: AnswerOption[][] = [[], [], [], [], [], []];
  for (const item of indexed) {
    if (kind && item.option.kind !== kind) continue;
    let bucket = 0;
    if (tokens.length) {
      if (!tokens.every(token => item.text.includes(token)) && !romanTokens.every(token => item.romanText.includes(token))) continue;
      if (item.title === normalized) bucket = 5;
      else if (item.title.startsWith(normalized)) bucket = 4;
      else if (item.title.includes(normalized)) bucket = 3;
      else if (item.terms.some(term => term.startsWith(normalized))) bucket = 2;
      else bucket = 1;
    }
    if (buckets[bucket].length < cap) buckets[bucket].push(item.option);
    if (!tokens.length && buckets[0].length === cap) break;
  }
  return [5, 4, 3, 2, 1, 0].flatMap(bucket => buckets[bucket]).slice(0, cap);
}

export function questionKind(question: Pick<Question, 'kind'>): AnswerOption['kind'] {
  if (question.kind === 'game') return 'game';
  return ['song', 'speed', 'instrumental'].includes(question.kind) ? 'song' : 'film';
}

function optionNames(option: AnswerOption): string[] {
  return [option.title, ...(option.aliases || [])].map(normalizeAnswer);
}

/** Exact normalized aliases are accepted; suggestion fuzzy/transliteration logic never grades an answer. */
export function answerMatches(question: Pick<Question, 'kind' | 'answer' | 'alternatives'>, submitted: { answerId?: string; text?: string }): boolean {
  const accepted = [question.answer, ...question.alternatives].map(normalizeAnswer).filter(Boolean);
  if (submitted.answerId) {
    const option = findAnswerOption(submitted.answerId);
    if (!option || option.kind !== questionKind(question)) return false;
    if (option.kind === 'song') {
      const full = [normalizeAnswer(`${option.artist} ${option.title}`), normalizeAnswer(`${option.title} ${option.artist}`)];
      // A selected cover with the same title must not pass a different recording artist's question.
      if (full.some(value => accepted.includes(value))) return true;
      const canonical = normalizeAnswer(question.answer);
      if (canonicalSongNames.has(canonical)) return false;
      // Imported title-only questions cannot disambiguate artists; only explicit title aliases are usable.
      return !/[—–]/.test(question.answer) && optionNames(option).some(value => accepted.includes(value));
    }
    return optionNames(option).some(value => accepted.includes(value));
  }
  const text = normalizeAnswer(submitted.text || '');
  if (!text || !accepted.includes(text)) return false;
  if (questionKind(question) === 'song') {
    // Bare ambiguous names are resolved through the artist choices in the search UI.
    if ((songTitleCounts.get(text) || 0) > 1) return false;
  }
  return true;
}
