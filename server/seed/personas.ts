// The cast. 36 handles, one signed-in user, and a follow graph that is
// generated rather than hand-written so 2-hop social proof crosses clusters.
//
// avatarSeed format: "<mode>:<paletteIdx>:<glyph>"
//   mode         one of aurora | cut | arcs | prism | grid (content-bible §3.2)
//   paletteIdx   index into PALETTES as listed in content-bible §3.1
//   glyph        the persona's primary cluster slug, used for the corner mark
// Every (mode, paletteIdx) pair below is unique, so no two avatars collide even
// before the handle hash is applied.

import type { VerifiedType } from '../../shared/types.ts';

export interface SeedPersona {
  handle: string;
  displayName: string;
  bio: string;
  location: string;
  website: string;
  avatarSeed: string;
  avatarColor: string;
  bannerColor: string;
  verifiedType: VerifiedType;
  followersCount: number;
  followingCount: number;
  postsCount: number;
  personaTopics: string[];
  personaStyle: string;
  /** Primary cluster. `general` for @alex, who is deliberately unclustered. */
  cluster: string;
  /** Set only on the four bridge accounts. */
  secondaryCluster?: string;
  quality: number;
  isMe?: boolean;
}

export const SEED_PERSONAS: SeedPersona[] = [
  // ---------------------------------------------------------------- ai
  {
    handle: 'draselmour',
    displayName: 'Dr. Asel Mour',
    bio: 'evaluation researcher. i break models for a living and get blamed for it.',
    location: 'Berlin, DE',
    website: 'https://draselmour.com',
    avatarSeed: 'arcs:0:ai',
    avatarColor: '#D08C60',
    bannerColor: '#E9E4DA',
    verifiedType: 'blue',
    followersCount: 48200,
    followingCount: 611,
    postsCount: 1840,
    personaTopics: ['ai'],
    personaStyle: 'researcher',
    cluster: 'ai',
    quality: 0.93,
  },
  {
    handle: 'tokenvandal',
    displayName: 'Priya Raghunathan',
    bio: 'inference infra. i make your model smaller and your bill sadder.',
    location: 'Chennai, IN',
    website: 'https://priyar.dev',
    avatarSeed: 'prism:1:ai',
    avatarColor: '#C7F464',
    bannerColor: '#DEE7E1',
    verifiedType: 'none',
    followersCount: 31700,
    followingCount: 288,
    postsCount: 962,
    personaTopics: ['ai', 'engineering'],
    personaStyle: 'builder',
    cluster: 'ai',
    quality: 0.9,
  },
  {
    handle: 'grainofsalts',
    displayName: 'Sal Taylor',
    bio: 'writing about AI for people who have to use it. receipts in the replies.',
    location: 'Bristol, UK',
    website: 'https://grainofsalts.co.uk',
    avatarSeed: 'cut:2:ai',
    avatarColor: '#C1443C',
    bannerColor: '#ECDFD9',
    verifiedType: 'blue',
    followersCount: 212000,
    followingCount: 1204,
    postsCount: 6120,
    personaTopics: ['ai', 'culture'],
    personaStyle: 'critic',
    cluster: 'ai',
    quality: 0.95,
  },
  {
    handle: 'quietcompute',
    displayName: 'Nadia Oyelaran',
    bio: 'silicon + inference cost. the power bill is the roadmap.',
    location: 'Austin, TX',
    website: 'https://nadiaoyelaran.com',
    avatarSeed: 'grid:3:ai',
    avatarColor: '#8FD8C4',
    bannerColor: '#D9E4E6',
    verifiedType: 'none',
    followersCount: 9400,
    followingCount: 402,
    postsCount: 741,
    personaTopics: ['ai', 'engineering'],
    personaStyle: 'builder',
    cluster: 'ai',
    secondaryCluster: 'engineering',
    quality: 0.88,
  },

  // --------------------------------------------------------- engineering
  {
    handle: 'nullcheck',
    displayName: 'Bilal Haddad',
    bio: 'payments infra. i have seen your money and it is a row in a table.',
    location: 'Dublin, IE',
    website: 'https://nullcheck.dev',
    avatarSeed: 'cut:4:engineering',
    avatarColor: '#A8E05F',
    bannerColor: '#DFE6E4',
    verifiedType: 'blue',
    followersCount: 22800,
    followingCount: 331,
    postsCount: 1180,
    personaTopics: ['engineering'],
    personaStyle: 'builder',
    cluster: 'engineering',
    quality: 0.87,
  },
  {
    handle: 'slowquery',
    displayName: 'Wen Li',
    bio: "database internals. twenty years of other people's schemas.",
    location: 'Vancouver, CA',
    website: 'https://slowquery.ca',
    avatarSeed: 'arcs:5:engineering',
    avatarColor: '#E3C9A0',
    bannerColor: '#E8E3D6',
    verifiedType: 'none',
    followersCount: 67300,
    followingCount: 174,
    postsCount: 2310,
    personaTopics: ['engineering', 'science'],
    personaStyle: 'educator',
    cluster: 'engineering',
    quality: 0.94,
  },
  {
    handle: 'bigredbutton',
    displayName: 'Fiona Gallacher',
    bio: "SRE. i get paged so you don't. postmortems are literature.",
    location: 'Glasgow, UK',
    website: 'https://bigredbutton.scot',
    avatarSeed: 'prism:6:engineering',
    avatarColor: '#F7E7CE',
    bannerColor: '#EADFD5',
    verifiedType: 'none',
    followersCount: 14900,
    followingCount: 587,
    postsCount: 1420,
    personaTopics: ['engineering'],
    personaStyle: 'operator',
    cluster: 'engineering',
    quality: 0.86,
  },

  // ---------------------------------------------------------------- design
  {
    handle: 'opticallycorrect',
    displayName: 'Yusuf Adeyemi',
    bio: 'type designer. i will find the wrong apostrophe. it is not personal. it is personal.',
    location: 'Lagos, NG',
    website: 'https://adeyemi.type',
    avatarSeed: 'grid:7:design',
    avatarColor: '#3B3A8C',
    bannerColor: '#EDE3D8',
    verifiedType: 'blue',
    followersCount: 96100,
    followingCount: 892,
    postsCount: 3140,
    personaTopics: ['design'],
    personaStyle: 'craftsman',
    cluster: 'design',
    quality: 0.95,
  },
  {
    handle: 'gridcrimes',
    displayName: 'Hana Kovač',
    bio: 'product design. screenshots of things that should not be like this.',
    location: 'Zagreb, HR',
    website: 'https://hanakovac.design',
    avatarSeed: 'cut:8:design',
    avatarColor: '#D9C7F0',
    bannerColor: '#E4DEEA',
    verifiedType: 'blue',
    followersCount: 38500,
    followingCount: 445,
    postsCount: 2040,
    personaTopics: ['design', 'startups'],
    personaStyle: 'critic',
    cluster: 'design',
    quality: 0.9,
  },
  {
    handle: 'motionperson',
    displayName: 'Ren Takahashi',
    bio: 'interaction + motion. 160ms is a personality.',
    location: 'Osaka, JP',
    website: 'https://ren.graphics',
    avatarSeed: 'arcs:9:design',
    avatarColor: '#9FE3CE',
    bannerColor: '#DAE7E3',
    verifiedType: 'none',
    followersCount: 11200,
    followingCount: 209,
    postsCount: 388,
    personaTopics: ['design'],
    personaStyle: 'craftsman',
    cluster: 'design',
    quality: 0.85,
  },
  {
    handle: 'tasteandtype',
    displayName: 'June Park',
    bio: 'design partner at a seed fund. i delete features for a living.',
    location: 'San Francisco, CA',
    website: 'https://junepark.design',
    avatarSeed: 'prism:10:design',
    avatarColor: '#2D5BFF',
    bannerColor: '#E3E6EF',
    verifiedType: 'blue',
    followersCount: 24800,
    followingCount: 1331,
    postsCount: 1650,
    personaTopics: ['design', 'startups'],
    personaStyle: 'advisor',
    cluster: 'design',
    secondaryCluster: 'startups',
    quality: 0.89,
  },

  // -------------------------------------------------------------- startups
  {
    handle: 'warmintro',
    displayName: 'Maya Besson',
    bio: 'founder. ops tooling for mid-size logistics. $41k MRR, 3 people, 1 shared calendar.',
    location: 'Paris, FR',
    website: 'https://mayabesson.fr',
    avatarSeed: 'grid:5:startups',
    avatarColor: '#E9D5AA',
    bannerColor: '#E7E3D5',
    verifiedType: 'none',
    followersCount: 18600,
    followingCount: 968,
    postsCount: 1490,
    personaTopics: ['startups'],
    personaStyle: 'founder',
    cluster: 'startups',
    quality: 0.84,
  },
  {
    handle: 'dilutive',
    displayName: 'Sam Ochieng',
    bio: 'seed investor. i will tell you the real reason your round is slow.',
    location: 'London, UK',
    website: 'https://samochieng.com',
    avatarSeed: 'cut:11:startups',
    avatarColor: '#E8B84B',
    bannerColor: '#DCE3EA',
    verifiedType: 'blue',
    followersCount: 44000,
    followingCount: 712,
    postsCount: 2860,
    personaTopics: ['startups', 'markets'],
    personaStyle: 'investor',
    cluster: 'startups',
    quality: 0.88,
  },
  {
    handle: 'ramen_profitable',
    displayName: 'Kaito Mori',
    bio: 'shipping small software. 9 products, 2 alive, 1 profitable.',
    location: 'Tokyo, JP',
    website: 'https://kaitomori.jp',
    avatarSeed: 'arcs:2:startups',
    avatarColor: '#CB5542',
    bannerColor: '#EFE1DC',
    verifiedType: 'none',
    followersCount: 27400,
    followingCount: 121,
    postsCount: 970,
    personaTopics: ['startups', 'engineering'],
    personaStyle: 'builder',
    cluster: 'startups',
    quality: 0.86,
  },

  // --------------------------------------------------------------- science
  {
    handle: 'deepfieldnotes',
    displayName: 'Dr. Ines Albuquerque',
    bio: 'paleoclimate. lake cores, ash layers, and 74,000-year-old weather.',
    location: 'Lisbon, PT',
    website: 'https://deepfieldnotes.org',
    avatarSeed: 'prism:3:science',
    avatarColor: '#98DFD1',
    bannerColor: '#D9E6E1',
    verifiedType: 'blue',
    followersCount: 55800,
    followingCount: 388,
    postsCount: 1720,
    personaTopics: ['science'],
    personaStyle: 'researcher',
    cluster: 'science',
    quality: 0.94,
  },
  {
    handle: 'perijove',
    displayName: 'Dr. Ravi Chandrasekaran',
    bio: 'planetary science. moons, ice, and instruments that are basically rulers.',
    location: 'Flagstaff, AZ',
    website: 'https://perijove.space',
    avatarSeed: 'cut:0:science',
    avatarColor: '#D79D68',
    bannerColor: '#E6E1EC',
    verifiedType: 'blue',
    followersCount: 88200,
    followingCount: 601,
    postsCount: 4210,
    personaTopics: ['science', 'ai'],
    personaStyle: 'researcher',
    cluster: 'science',
    quality: 0.92,
  },
  {
    handle: 'allostery',
    displayName: 'Dr. Chidi Nwosu',
    bio: 'structural biology. crystals, synchrotrons, and four-year pictures.',
    location: 'Ibadan, NG',
    website: 'https://chidinwosu.org',
    avatarSeed: 'grid:8:science',
    avatarColor: '#E4D2F4',
    bannerColor: '#E9E1EC',
    verifiedType: 'none',
    followersCount: 12300,
    followingCount: 244,
    postsCount: 512,
    personaTopics: ['science'],
    personaStyle: 'researcher',
    cluster: 'science',
    quality: 0.9,
  },

  // --------------------------------------------------------------- culture
  {
    handle: 'thirdactproblem',
    displayName: 'Delphine Roux',
    bio: 'film criticism. i write about structure because nobody else will.',
    location: 'Marseille, FR',
    website: 'https://delphineroux.fr',
    avatarSeed: 'cut:6:culture',
    avatarColor: '#EAD6B0',
    bannerColor: '#EBDCD3',
    verifiedType: 'blue',
    followersCount: 168000,
    followingCount: 1876,
    postsCount: 5320,
    personaTopics: ['culture'],
    personaStyle: 'critic',
    cluster: 'culture',
    quality: 0.95,
  },
  {
    handle: 'b_side_archivist',
    displayName: 'Otis Mbeki',
    bio: 'music writing. b-sides, outtakes, and the 60% of good songs nobody streams.',
    location: 'Johannesburg, ZA',
    website: 'https://bsidearchivist.com',
    avatarSeed: 'prism:5:culture',
    avatarColor: '#DDBC96',
    bannerColor: '#E7E1D4',
    verifiedType: 'none',
    followersCount: 41700,
    followingCount: 2109,
    postsCount: 3890,
    personaTopics: ['culture'],
    personaStyle: 'storyteller',
    cluster: 'culture',
    quality: 0.91,
  },
  {
    handle: 'museumfatigue',
    displayName: 'Priyanka Iyer',
    bio: "art criticism + curation. i read the wall text so you don't have to.",
    location: 'Mumbai, IN',
    website: 'https://priyankaiyer.art',
    avatarSeed: 'grid:9:culture',
    avatarColor: '#A9E9DA',
    bannerColor: '#DCE8E4',
    verifiedType: 'none',
    followersCount: 29900,
    followingCount: 704,
    postsCount: 1560,
    personaTopics: ['culture', 'design'],
    personaStyle: 'critic',
    cluster: 'culture',
    quality: 0.9,
  },
  {
    handle: 'subtitle_drift',
    displayName: 'Joaquín Herrera',
    bio: "translator. subtitles, dubbing scripts, and the words that don't survive.",
    location: 'Mexico City, MX',
    website: 'https://subtitledrift.mx',
    avatarSeed: 'arcs:3:culture',
    avatarColor: '#86D2B7',
    bannerColor: '#D8E5E3',
    verifiedType: 'none',
    followersCount: 63400,
    followingCount: 519,
    postsCount: 2970,
    personaTopics: ['culture'],
    personaStyle: 'translator',
    cluster: 'culture',
    quality: 0.92,
  },

  // ---------------------------------------------------------------- sports
  {
    handle: 'lowblockpoet',
    displayName: 'Karim Belkacem',
    bio: 'tactics. arrows on clips. the low block is a personality test.',
    location: 'Marseille, FR',
    website: 'https://lowblock.press',
    avatarSeed: 'cut:3:sports',
    avatarColor: '#9CDAD2',
    bannerColor: '#DCE7E5',
    verifiedType: 'none',
    followersCount: 73500,
    followingCount: 943,
    postsCount: 3460,
    personaTopics: ['sports', 'cities'],
    personaStyle: 'analyst',
    cluster: 'sports',
    quality: 0.91,
  },
  {
    handle: 'pace_and_space',
    displayName: 'Tasha Brooks',
    bio: 'NBA numbers. the number is not points. the number has never been points.',
    location: 'Atlanta, GA',
    website: 'https://paceandspace.news',
    avatarSeed: 'grid:6:sports',
    avatarColor: '#F4DCC2',
    bannerColor: '#EBDCD4',
    verifiedType: 'blue',
    followersCount: 134000,
    followingCount: 1102,
    postsCount: 7840,
    personaTopics: ['sports'],
    personaStyle: 'analyst',
    cluster: 'sports',
    quality: 0.93,
  },
  {
    handle: 'followon',
    displayName: 'Anil Wickramasinghe',
    bio: 'cricket. day 4, session 2, and nothing is happening. until it is.',
    location: 'Colombo, LK',
    website: 'https://followon.lk',
    avatarSeed: 'arcs:6:sports',
    avatarColor: '#EFDDBE',
    bannerColor: '#EEDFD6',
    verifiedType: 'none',
    followersCount: 19800,
    followingCount: 366,
    postsCount: 2110,
    personaTopics: ['sports', 'culture'],
    personaStyle: 'storyteller',
    cluster: 'sports',
    quality: 0.87,
  },
  {
    handle: 'touchlineeconomist',
    displayName: 'Amara Diallo',
    bio: "the business of sport, and the tram that can't hold 62,000 people.",
    location: 'Brussels, BE',
    website: 'https://touchline.report',
    avatarSeed: 'grid:13:sports',
    avatarColor: '#1F4E8C',
    bannerColor: '#DCE5EE',
    verifiedType: 'none',
    followersCount: 39300,
    followingCount: 788,
    postsCount: 1980,
    personaTopics: ['sports', 'cities'],
    personaStyle: 'analyst',
    cluster: 'sports',
    secondaryCluster: 'cities',
    quality: 0.88,
  },

  // --------------------------------------------------------------- markets
  {
    handle: 'basispoints',
    displayName: 'Elena Petrova',
    bio: 'rates. i price the thing that prices everything else.',
    location: 'London, UK',
    website: 'https://basispoints.co',
    avatarSeed: 'grid:11:markets',
    avatarColor: '#EDCC55',
    bannerColor: '#DFE5EC',
    verifiedType: 'none',
    followersCount: 57100,
    followingCount: 493,
    postsCount: 2640,
    personaTopics: ['markets'],
    personaStyle: 'analyst',
    cluster: 'markets',
    quality: 0.91,
  },
  {
    handle: 'drawdown_diary',
    displayName: 'Marcus Bell',
    bio: 'i trade my own money and write down what happens. unfortunately.',
    location: 'Chicago, IL',
    website: 'https://drawdowndiary.com',
    avatarSeed: 'prism:4:markets',
    avatarColor: '#A5E668',
    bannerColor: '#E3E7DC',
    verifiedType: 'none',
    followersCount: 33600,
    followingCount: 1489,
    postsCount: 4120,
    personaTopics: ['markets', 'humor'],
    personaStyle: 'trader',
    cluster: 'markets',
    quality: 0.85,
  },
  {
    handle: 'illiquid_assets',
    displayName: 'Grace Muthoni',
    bio: 'private markets. i read the footnote on the valuation.',
    location: 'Nairobi, KE',
    website: 'https://illiquidassets.co',
    avatarSeed: 'grid:4:markets',
    avatarColor: '#ACDA55',
    bannerColor: '#E1E6DC',
    verifiedType: 'none',
    followersCount: 16400,
    followingCount: 377,
    postsCount: 880,
    personaTopics: ['markets'],
    personaStyle: 'forensic',
    cluster: 'markets',
    quality: 0.92,
  },
  {
    handle: 'linegoesup',
    displayName: 'Dev Sharma',
    bio: 'finance shitposting with a CFA and a grudge.',
    location: 'Toronto, CA',
    website: 'https://linegoesup.ca',
    avatarSeed: 'cut:12:markets',
    avatarColor: '#C4E86B',
    bannerColor: '#E4E9E1',
    verifiedType: 'none',
    followersCount: 152000,
    followingCount: 2214,
    postsCount: 9210,
    personaTopics: ['markets', 'humor'],
    personaStyle: 'satirist',
    cluster: 'markets',
    secondaryCluster: 'humor',
    quality: 0.9,
  },

  // ---------------------------------------------------------------- cities
  {
    handle: 'curbcut',
    displayName: 'Rosa Delgado',
    bio: 'urban planner. i count people at 7am and argue with the traffic model.',
    location: 'Barcelona, ES',
    website: 'https://curbcut.es',
    avatarSeed: 'grid:2:cities',
    avatarColor: '#B23C3F',
    bannerColor: '#F0DFD9',
    verifiedType: 'none',
    followersCount: 26200,
    followingCount: 654,
    postsCount: 2240,
    personaTopics: ['cities'],
    personaStyle: 'planner',
    cluster: 'cities',
    quality: 0.9,
  },
  {
    handle: 'transitmapghost',
    displayName: 'Hyun-woo Bae',
    bio: 'transit maps. i redraw systems for fun and find the missing interchange.',
    location: 'Seoul, KR',
    website: 'https://transitmapghost.kr',
    avatarSeed: 'grid:0:cities',
    avatarColor: '#C97B58',
    bannerColor: '#E4E3DA',
    verifiedType: 'none',
    followersCount: 45900,
    followingCount: 231,
    postsCount: 1360,
    personaTopics: ['cities', 'design'],
    personaStyle: 'cartographer',
    cluster: 'cities',
    quality: 0.89,
  },
  {
    handle: 'thirdplace_theory',
    displayName: 'Miriam Weiss',
    bio: 'urban sociology. benches, plazas, and the difference between a café and a place.',
    location: 'Vienna, AT',
    website: 'https://thirdplace.at',
    avatarSeed: 'arcs:8:cities',
    avatarColor: '#CDBCEB',
    bannerColor: '#E5DFEC',
    verifiedType: 'none',
    followersCount: 21500,
    followingCount: 812,
    postsCount: 1140,
    personaTopics: ['cities', 'culture'],
    personaStyle: 'essayist',
    cluster: 'cities',
    quality: 0.88,
  },

  // ----------------------------------------------------------------- humor
  {
    handle: 'dramatic_pause',
    displayName: 'Chloe Tran',
    bio: 'comedy writer. I put the joke on the second line.',
    location: 'Melbourne, AU',
    website: 'https://chloetran.com.au',
    avatarSeed: 'cut:5:humor',
    avatarColor: '#E5D8AD',
    bannerColor: '#ECE4D8',
    verifiedType: 'blue',
    followersCount: 187000,
    followingCount: 1377,
    postsCount: 6410,
    personaTopics: ['humor'],
    personaStyle: 'comic',
    cluster: 'humor',
    quality: 0.94,
  },
  {
    handle: 'settings_menu',
    displayName: 'Dom Achterberg',
    bio: 'lowercase. no punctuation. one observation per day.',
    location: 'Amsterdam, NL',
    website: 'https://settingsmenu.nl',
    avatarSeed: 'prism:0:humor',
    avatarColor: '#D1A46F',
    bannerColor: '#E6E5DE',
    verifiedType: 'none',
    followersCount: 98600,
    followingCount: 88,
    postsCount: 1180,
    personaTopics: ['humor', 'design'],
    personaStyle: 'absurdist',
    cluster: 'humor',
    quality: 0.9,
  },
  {
    handle: 'corporate_stoic',
    displayName: 'Bea Okonjo',
    bio: 'ex-agency. i translate corporate into English.',
    location: 'Lagos, NG',
    website: 'https://beaokonjo.com',
    avatarSeed: 'prism:2:humor',
    avatarColor: '#C2634A',
    bannerColor: '#F0DFDA',
    verifiedType: 'blue',
    followersCount: 301000,
    followingCount: 1940,
    postsCount: 8740,
    personaTopics: ['humor', 'startups'],
    personaStyle: 'satirist',
    cluster: 'humor',
    quality: 0.96,
  },

  // ------------------------------------------------------- signed-in user
  {
    handle: 'alex',
    displayName: 'Alex Rivera',
    bio: 'building things on the internet. opinions are load-bearing.',
    location: 'Austin, TX',
    website: 'https://alexrivera.dev',
    avatarSeed: 'arcs:7:general',
    avatarColor: '#433A9B',
    bannerColor: '#E7E4EC',
    verifiedType: 'none',
    followersCount: 847,
    followingCount: 14,
    postsCount: 3,
    personaTopics: ['ai', 'engineering', 'design'],
    personaStyle: 'generalist',
    cluster: 'general',
    quality: 0.6,
    isMe: true,
  },
];

export const ME_HANDLE = 'alex';

/** Handles @alex follows at seed time: 14 people across 6 clusters. */
const ALEX_FOLLOWS = [
  'draselmour',
  'tokenvandal',
  'quietcompute',
  'grainofsalts',
  'nullcheck',
  'slowquery',
  'bigredbutton',
  'gridcrimes',
  'opticallycorrect',
  'warmintro',
  'dilutive',
  'deepfieldnotes',
  'perijove',
  'curbcut',
];

/** The 14 personas who follow @alex back. This is the social-proof backbone. */
const ALEX_FOLLOWERS = [
  'tokenvandal',
  'quietcompute',
  'nullcheck',
  'bigredbutton',
  'gridcrimes',
  'motionperson',
  'tasteandtype',
  'ramen_profitable',
  'allostery',
  'subtitle_drift',
  'followon',
  'drawdown_diary',
  'transitmapghost',
  'settings_menu',
];

const BIG_ACCOUNTS = [
  'grainofsalts',
  'thirdactproblem',
  'dramatic_pause',
  'corporate_stoic',
  'linegoesup',
  'pace_and_space',
];

/** Topic-to-topic affinity, content-bible §1.11. Used for cross-cluster edges. */
const AFFINITY: Record<string, Array<[string, number]>> = {
  ai: [
    ['engineering', 0.85],
    ['startups', 0.7],
    ['science', 0.6],
    ['design', 0.55],
  ],
  engineering: [
    ['ai', 0.85],
    ['startups', 0.55],
    ['design', 0.45],
  ],
  design: [
    ['startups', 0.65],
    ['ai', 0.55],
    ['culture', 0.55],
    ['cities', 0.5],
  ],
  startups: [
    ['ai', 0.7],
    ['design', 0.65],
    ['markets', 0.6],
    ['engineering', 0.55],
  ],
  science: [
    ['ai', 0.6],
    ['culture', 0.45],
    ['cities', 0.35],
  ],
  culture: [
    ['design', 0.55],
    ['humor', 0.55],
    ['science', 0.45],
    ['cities', 0.4],
  ],
  sports: [
    ['humor', 0.5],
    ['markets', 0.45],
    ['cities', 0.4],
  ],
  markets: [
    ['startups', 0.6],
    ['humor', 0.55],
    ['sports', 0.45],
    ['ai', 0.45],
  ],
  cities: [
    ['design', 0.5],
    ['humor', 0.45],
    ['sports', 0.4],
    ['culture', 0.4],
  ],
  humor: [
    ['culture', 0.55],
    ['markets', 0.55],
    ['startups', 0.5],
    ['sports', 0.5],
    ['design', 0.45],
  ],
};

/** mulberry32 — deterministic, so every fresh clone gets the same world. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Builds the follow graph from four ordered rules (content-bible §2.12):
 *   R1  intra-cluster density, p = 0.72
 *   R1b affinity follows into the 3 warmest neighbouring clusters
 *   R2  bridge spine, both directions
 *   R3  ascending follow + selective follow-backs from the big accounts
 *   R4  40 ghost edges from a seeded PRNG
 * then @alex's 14 outgoing and 14 incoming edges, then a repair pass so no
 * persona is an orphan and nobody's timeline is empty.
 */
export function generateFollowEdges(handleToId: Map<string, number>): Array<[number, number]> {
  const rnd = mulberry32(0xc0ffee);
  const people = SEED_PERSONAS.filter((p) => p.handle !== ME_HANDLE);
  const byHandle = new Map(people.map((p) => [p.handle, p]));
  const edges = new Set<string>();

  const add = (from: string, to: string): void => {
    if (from === to) return;
    if (!byHandle.has(from) || !byHandle.has(to)) return;
    edges.add(`${from}>${to}`);
  };

  const cluster = (slug: string): SeedPersona[] =>
    people.filter((p) => p.cluster === slug || p.secondaryCluster === slug);

  // R1 — intra-cluster density.
  const slugs = [...new Set(people.map((p) => p.cluster))];
  for (const slug of slugs) {
    for (const a of cluster(slug)) {
      for (const b of cluster(slug)) {
        if (a.handle === b.handle) continue;
        if (rnd() < 0.72) add(a.handle, b.handle);
      }
    }
  }

  // R1b — affinity follows. Each persona picks 3–5 people from neighbouring
  // clusters, which is where most of the cross-cluster edges come from.
  for (const p of people) {
    const neighbours = (AFFINITY[p.cluster] ?? []).slice(0, 3);
    const picks = 3 + Math.floor(rnd() * 3);
    for (let i = 0; i < picks; i++) {
      const [slug] = neighbours[Math.floor(rnd() * neighbours.length)];
      const pool = cluster(slug).filter((q) => q.handle !== p.handle);
      if (pool.length === 0) continue;
      add(p.handle, pool[Math.floor(rnd() * pool.length)].handle);
    }
  }

  // R2 — the bridge spine. A bridge follows every native of both its clusters,
  // and at least two natives of each cluster follow the bridge back.
  for (const bridge of people.filter((p) => p.secondaryCluster)) {
    const homes = [bridge.cluster, bridge.secondaryCluster as string];
    for (const slug of homes) {
      const natives = people.filter((p) => p.cluster === slug && !p.secondaryCluster);
      for (const n of natives) add(bridge.handle, n.handle);
      const back = [...natives].sort((a, b) => b.followersCount - a.followersCount).slice(0, 2);
      for (const n of back) add(n.handle, bridge.handle);
    }
  }

  // R3 — ascending follow. Everyone under 60K follows the big accounts; the big
  // accounts follow back exactly two people, chosen from another cluster.
  const big = BIG_ACCOUNTS.map((h) => byHandle.get(h)).filter((p): p is SeedPersona => !!p);
  for (const p of people) {
    if (big.some((b) => b.handle === p.handle)) continue;
    if (p.followersCount >= 60000) continue;
    for (const b of big) add(p.handle, b.handle);
  }
  for (const b of big) {
    const pool = people.filter((p) => p.cluster !== b.cluster && p.followersCount < 60000);
    const sorted = [...pool].sort((x, y) => y.quality - x.quality);
    add(b.handle, sorted[Math.floor(rnd() * 6)].handle);
    add(b.handle, sorted[8 + Math.floor(rnd() * 8)].handle);
  }

  // R4 — 40 messy one-directional edges, weighted toward same cluster.
  for (let i = 0; i < 40; i++) {
    const a = people[Math.floor(rnd() * people.length)];
    const sameCluster = cluster(a.cluster).filter((p) => p.handle !== a.handle);
    const pool = rnd() < 0.7 && sameCluster.length > 0 ? sameCluster : people;
    const b = pool[Math.floor(rnd() * pool.length)];
    if (b && b.handle !== a.handle) add(a.handle, b.handle);
  }

  // @alex: 14 out, 14 in. Alex is excluded from the rules above so the
  // Following tab stays legible and five clusters stay fully out-of-network.
  for (const h of ALEX_FOLLOWS) {
    if (byHandle.has(h)) edges.add(`${ME_HANDLE}>${h}`);
  }
  for (const h of ALEX_FOLLOWERS) {
    if (byHandle.has(h)) edges.add(`${h}>${ME_HANDLE}`);
  }

  // Repair pass: >= 4 followers and >= 4 follows for every persona.
  const followersOf = (h: string): string[] =>
    [...edges].filter((e) => e.endsWith(`>${h}`)).map((e) => e.slice(0, e.indexOf('>')));
  const followingOf = (h: string): string[] =>
    [...edges].filter((e) => e.startsWith(`${h}>`)).map((e) => e.slice(e.indexOf('>') + 1));

  for (const p of people) {
    let guard = 0;
    while (followersOf(p.handle).length < 4 && guard++ < 8) {
      const candidates = cluster(p.cluster)
        .filter((q) => q.handle !== p.handle && !edges.has(`${q.handle}>${p.handle}`))
        .sort((a, b) => a.followersCount - b.followersCount);
      const pick = candidates[0] ?? people.find((q) => q.handle !== p.handle);
      if (!pick) break;
      add(pick.handle, p.handle);
    }
    guard = 0;
    while (followingOf(p.handle).length < 4 && guard++ < 8) {
      const candidates = people
        .filter((q) => q.handle !== p.handle && !edges.has(`${p.handle}>${q.handle}`))
        .sort((a, b) => b.quality - a.quality);
      const pick = candidates[Math.floor(rnd() * Math.min(6, candidates.length))];
      if (!pick) break;
      add(p.handle, pick.handle);
    }
  }

  const out: Array<[number, number]> = [];
  for (const edge of edges) {
    const i = edge.indexOf('>');
    const from = handleToId.get(edge.slice(0, i));
    const to = handleToId.get(edge.slice(i + 1));
    if (from === undefined || to === undefined) continue;
    out.push([from, to]);
  }
  return out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}
