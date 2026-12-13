import { INITIAL_TARGET_SLUG } from "@/modules/targets/defaults";

export interface OfficialChannelEntry {
  platform: "YouTube" | "Instagram" | "Facebook" | "X" | "Other";
  channelCode: string;
  channelType: "Main" | "Regional" | "Ancillary" | "Intl";
  language: string;
  link: string;
  handles: string[];
  channelIds: string[];
  displayNames: string[];
}

export const OFFICIAL_CHANNELS: OfficialChannelEntry[] = [
  {
    platform: "YouTube",
    channelCode: "YTH",
    channelType: "Main",
    language: "Hindi",
    link: "https://www.youtube.com/@ShriPrashant",
    handles: ["@shriprashant"],
    channelIds: ["UCMgapddJymOC6MBOiOqia1A"],
    displayNames: ["आचार्य प्रशान्त - acharya prashant", "acharya prashant"],
  },
  {
    platform: "YouTube",
    channelCode: "YTE",
    channelType: "Main",
    language: "English",
    link: "https://www.youtube.com/@AcharyaPrashant",
    handles: ["@acharyaprashant"],
    channelIds: [],
    displayNames: ["acharya prashant"],
  },
  {
    platform: "YouTube",
    channelCode: "YTH-Gyaan-Masti",
    channelType: "Ancillary",
    language: "Hindi",
    link: "https://www.youtube.com/@Gyaan_Masti_AP",
    handles: ["@gyaan_masti_ap"],
    channelIds: [],
    displayNames: ["ज्ञान मस्ती", "gyaan masti"],
  },
  {
    platform: "YouTube",
    channelCode: "YTE-AP-Kidz",
    channelType: "Ancillary",
    language: "English",
    link: "https://www.youtube.com/@AP_Kidz",
    handles: ["@ap_kidz"],
    channelIds: [],
    displayNames: ["ap kidz"],
  },
  {
    platform: "YouTube",
    channelCode: "YTH-SKT",
    channelType: "Ancillary",
    language: "Hindi",
    link: "https://www.youtube.com/@ap_shakti_hindi",
    handles: ["@ap_shakti_hindi"],
    channelIds: [],
    displayNames: ["shakti"],
  },
  {
    platform: "YouTube",
    channelCode: "YTH-RDM",
    channelType: "Ancillary",
    language: "Hindi",
    link: "https://www.youtube.com/@ap_rashtradharma_hindi",
    handles: ["@ap_rashtradharma_hindi"],
    channelIds: [],
    displayNames: ["राष्ट्रधर्म", "rashtradharma"],
  },
  {
    platform: "YouTube",
    channelCode: "YTH-SGN",
    channelType: "Ancillary",
    language: "Hindi",
    link: "https://www.youtube.com/@ap_shastragyaan_hindi",
    handles: ["@ap_shastragyaan_hindi"],
    channelIds: [],
    displayNames: ["शास्त्रज्ञान", "shastragyaan"],
  },
  {
    platform: "YouTube",
    channelCode: "YTH-LKR",
    channelType: "Ancillary",
    language: "Hindi",
    link: "https://www.youtube.com/@ap_lalkaar",
    handles: ["@ap_lalkaar"],
    channelIds: [],
    displayNames: ["ललकार", "lalkaar"],
  },
  {
    platform: "YouTube",
    channelCode: "YTH-PKH",
    channelType: "Ancillary",
    language: "Hindi",
    link: "https://www.youtube.com/@ap_prakrati_hindi",
    handles: ["@ap_prakrati_hindi"],
    channelIds: [],
    displayNames: ["प्रकृति", "prakrati"],
  },
  {
    platform: "YouTube",
    channelCode: "YTE-SKE",
    channelType: "Ancillary",
    language: "English",
    link: "https://www.youtube.com/@ap_shakti_english",
    handles: ["@ap_shakti_english"],
    channelIds: [],
    displayNames: ["shakti english"],
  },
  {
    platform: "YouTube",
    channelCode: "YTE-SAS",
    channelType: "Ancillary",
    language: "English",
    link: "https://www.youtube.com/@ap_scripturesandsaints",
    handles: ["@ap_scripturesandsaints"],
    channelIds: [],
    displayNames: ["scriptures and saints"],
  },
  {
    platform: "YouTube",
    channelCode: "YTE-BF",
    channelType: "Ancillary",
    language: "English",
    link: "https://www.youtube.com/@ap_breakingfree",
    handles: ["@ap_breakingfree"],
    channelIds: [],
    displayNames: ["breaking free"],
  },
  {
    platform: "YouTube",
    channelCode: "YTE-BHT",
    channelType: "Ancillary",
    language: "English",
    link: "https://www.youtube.com/@ap_bharat_english",
    handles: ["@ap_bharat_english"],
    channelIds: [],
    displayNames: ["bharat"],
  },
  {
    platform: "YouTube",
    channelCode: "YTE-PKE",
    channelType: "Ancillary",
    language: "English",
    link: "https://www.youtube.com/@ap_prakrati_english",
    handles: ["@ap_prakrati_english"],
    channelIds: [],
    displayNames: ["prakrati"],
  },
  {
    platform: "YouTube",
    channelCode: "YT(R) Kan",
    channelType: "Regional",
    language: "Kannada",
    link: "https://www.youtube.com/channel/UC10GYPVQ1-vJsuW2g1UwRMw",
    handles: [],
    channelIds: ["UC10GYPVQ1-vJsuW2g1UwRMw"],
    displayNames: ["acharya prashant kannada"],
  },
  {
    platform: "YouTube",
    channelCode: "YT(R) Mar",
    channelType: "Regional",
    language: "Marathi",
    link: "https://www.youtube.com/@aacharyaprashant_marathi",
    handles: ["@aacharyaprashant_marathi"],
    channelIds: [],
    displayNames: ["acharya prashant marathi"],
  },
  {
    platform: "YouTube",
    channelCode: "YT(R) Tam",
    channelType: "Regional",
    language: "Tamil",
    link: "https://www.youtube.com/@ap_tamil",
    handles: ["@ap_tamil"],
    channelIds: [],
    displayNames: ["acharya prashant tamil"],
  },
  {
    platform: "YouTube",
    channelCode: "YT(R) Pun",
    channelType: "Regional",
    language: "Punjabi",
    link: "https://www.youtube.com/@ap_punjabi",
    handles: ["@ap_punjabi"],
    channelIds: [],
    displayNames: ["acharya prashant punjabi"],
  },
  {
    platform: "YouTube",
    channelCode: "YT(R) Mal",
    channelType: "Regional",
    language: "Malayalam",
    link: "https://www.youtube.com/@ap_malayalam",
    handles: ["@ap_malayalam"],
    channelIds: [],
    displayNames: ["acharya prashant malayalam"],
  },
  {
    platform: "YouTube",
    channelCode: "YT(R) Tel",
    channelType: "Regional",
    language: "Telugu",
    link: "https://www.youtube.com/@acharyaprashanttelugu",
    handles: ["@acharyaprashanttelugu"],
    channelIds: [],
    displayNames: ["acharya prashant telugu"],
  },
  {
    platform: "YouTube",
    channelCode: "YT(R) Guj",
    channelType: "Regional",
    language: "Gujarati",
    link: "https://www.youtube.com/@ap_gujarati",
    handles: ["@ap_gujarati"],
    channelIds: [],
    displayNames: ["acharya prashant gujarati"],
  },
  {
    platform: "YouTube",
    channelCode: "YT(R) Ben",
    channelType: "Regional",
    language: "Bengali",
    link: "https://www.youtube.com/@ap_bangla",
    handles: ["@ap_bangla"],
    channelIds: [],
    displayNames: ["acharya prashant bangla"],
  },
  {
    platform: "YouTube",
    channelCode: "YT(R) Odi",
    channelType: "Regional",
    language: "Odia",
    link: "https://www.youtube.com/@AcharyaPrashant_Odia",
    handles: ["@acharyaprashant_odia"],
    channelIds: [],
    displayNames: ["acharya prashant odia"],
  },
  {
    platform: "YouTube",
    channelCode: "YT(I) Chi",
    channelType: "Intl",
    language: "Chinese",
    link: "https://www.youtube.com/@acharyaprashantchinese",
    handles: ["@acharyaprashantchinese"],
    channelIds: [],
    displayNames: ["acharya prashant chinese"],
  },
  {
    platform: "YouTube",
    channelCode: "YT(I) Fre",
    channelType: "Intl",
    language: "French",
    link: "https://www.youtube.com/@acharyaprashantfrench",
    handles: ["@acharyaprashantfrench"],
    channelIds: [],
    displayNames: ["acharya prashant french"],
  },
  {
    platform: "YouTube",
    channelCode: "YT(I) Rus",
    channelType: "Intl",
    language: "Russian",
    link: "https://www.youtube.com/channel/UCrnmOrqlfNO_yPueBjWFYGg",
    handles: [],
    channelIds: ["UCrnmOrqlfNO_yPueBjWFYGg"],
    displayNames: ["acharya prashant russian"],
  },
  {
    platform: "YouTube",
    channelCode: "YT(I) Spa",
    channelType: "Intl",
    language: "Spanish",
    link: "https://www.youtube.com/@ap_spanish",
    handles: ["@ap_spanish"],
    channelIds: [],
    displayNames: ["acharya prashant spanish"],
  },
  {
    platform: "YouTube",
    channelCode: "YT(I) Ger",
    channelType: "Intl",
    language: "German",
    link: "https://www.youtube.com/@acharyaprashant.deutsch",
    handles: ["@acharyaprashant.deutsch"],
    channelIds: [],
    displayNames: ["acharya prashant deutsch"],
  },
  {
    platform: "YouTube",
    channelCode: "YT(I) Arb",
    channelType: "Intl",
    language: "Arabic",
    link: "https://www.youtube.com/@AcharyaPrashantArabic",
    handles: ["@acharyaprashantarabic"],
    channelIds: [],
    displayNames: ["acharya prashant arabic"],
  },
  {
    platform: "YouTube",
    channelCode: "YT(I) Ptg",
    channelType: "Intl",
    language: "Portuguese",
    link: "https://www.youtube.com/channel/UCzcBzkpg8UhSqoK8wD2Dgxg",
    handles: [],
    channelIds: ["UCzcBzkpg8UhSqoK8wD2Dgxg"],
    displayNames: ["acharya prashant portuguese"],
  },
  {
    platform: "Instagram",
    channelCode: "InstaH",
    channelType: "Main",
    language: "Hindi",
    link: "https://www.instagram.com/acharya_prashant_ap/",
    handles: ["acharya_prashant_ap", "@acharya_prashant_ap"],
    channelIds: [],
    displayNames: ["acharya_prashant_ap"],
  },
  {
    platform: "Instagram",
    channelCode: "InstaE",
    channelType: "Main",
    language: "English",
    link: "https://www.instagram.com/acharya_prashant_paf",
    handles: ["acharya_prashant_paf", "@acharya_prashant_paf"],
    channelIds: [],
    displayNames: ["acharya_prashant_paf"],
  },
  {
    platform: "Instagram",
    channelCode: "InstaE-AP-Kidz",
    channelType: "Ancillary",
    language: "English",
    link: "https://www.instagram.com/ap_kidz/",
    handles: ["ap_kidz", "@ap_kidz"],
    channelIds: [],
    displayNames: ["ap_kidz"],
  },
  {
    platform: "Instagram",
    channelCode: "InstaH-Gyaan-Masti",
    channelType: "Ancillary",
    language: "Hindi",
    link: "https://www.instagram.com/acharya_prashant_gyanmasti/",
    handles: ["acharya_prashant_gyanmasti", "@acharya_prashant_gyanmasti"],
    channelIds: [],
    displayNames: ["acharya_prashant_gyanmasti"],
  },
  {
    platform: "Instagram",
    channelCode: "Insta(R) Kan",
    channelType: "Regional",
    language: "Kannada",
    link: "https://www.instagram.com/acharya_prashant_kannada",
    handles: ["acharya_prashant_kannada", "@acharya_prashant_kannada"],
    channelIds: [],
    displayNames: ["acharya_prashant_kannada"],
  },
];

const OFFICIAL_CHANNEL_IDS = new Set(
  OFFICIAL_CHANNELS.flatMap((c) => c.channelIds.map((id) => id.trim())),
);

const OFFICIAL_HANDLES = new Set(
  OFFICIAL_CHANNELS.flatMap((c) =>
    c.handles.map((h) => h.trim().toLowerCase().replace(/^@/, "")),
  ),
);

const OFFICIAL_DISPLAY_NAMES = new Set(
  OFFICIAL_CHANNELS.flatMap((c) => c.displayNames.map((n) => n.trim().toLowerCase())),
);

export function matchOfficialChannel(input: {
  channelId?: string | null;
  channelName?: string | null;
  channelHandle?: string | null;
}): OfficialChannelEntry | null {
  const id = input.channelId?.trim();
  if (id && OFFICIAL_CHANNEL_IDS.has(id)) {
    return OFFICIAL_CHANNELS.find((c) => c.channelIds.includes(id)) ?? null;
  }

  const handle = input.channelHandle?.trim().toLowerCase().replace(/^@/, "");
  if (handle && OFFICIAL_HANDLES.has(handle)) {
    return (
      OFFICIAL_CHANNELS.find((c) =>
        c.handles.some((h) => h.toLowerCase().replace(/^@/, "") === handle),
      ) ?? null
    );
  }

  const name = input.channelName?.trim().toLowerCase();
  if (name) {
    const cleanName = name.replace(/^@/, "");
    if (OFFICIAL_HANDLES.has(cleanName)) {
      return (
        OFFICIAL_CHANNELS.find((c) =>
          c.handles.some((h) => h.toLowerCase().replace(/^@/, "") === cleanName),
        ) ?? null
      );
    }
    if (OFFICIAL_DISPLAY_NAMES.has(name)) {
      return (
        OFFICIAL_CHANNELS.find((c) => c.displayNames.includes(name)) ?? null
      );
    }
    // Check regional/ancillary prefix pattern e.g. "Acharya Prashant Bangla", "आचार्य प्रशान्त - ..."
    if (
      /^(acharya\s+prashant|आचार्य\s+प्रशान्?त)(\s*[-–|:]?\s*(hindi|english|bangla|bengali|kannada|malayalam|tamil|telugu|marathi|punjabi|gujarati|odia|arabic|chinese|french|russian|spanish|german|deutsch|acharya prashant))?$/i.test(
        name,
      )
    ) {
      return OFFICIAL_CHANNELS[1] ?? null;
    }
  }

  return null;
}

export function isOfficialChannel(input: {
  channelId?: string | null;
  channelName?: string | null;
  channelHandle?: string | null;
}): boolean {
  return matchOfficialChannel(input) !== null;
}

export function isOfficialChannelForTarget(
  targetSlug: string,
  input: {
    channelId?: string | null;
    channelName?: string | null;
    channelHandle?: string | null;
  },
): boolean {
  return targetSlug === INITIAL_TARGET_SLUG && isOfficialChannel(input);
}
