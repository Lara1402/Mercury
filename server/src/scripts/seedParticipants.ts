import bcrypt from "bcryptjs";
import { connectDB, disconnectDB, query, withTransaction } from "../config/db.js";
import { normalizePlatformHandle } from "../utils/platforms.js";
import { getBasePriceForCategory, type PlayerCategory } from "../utils/auctionRules.js";

interface RawParticipantSeed {
  name: string;
  avatarUrl: string;
  rollNumber: string;
  year: 1 | 2;
  email: string;
  cf?: string;
  lc?: string;
  cc?: string;
  gfg?: string;
  hr?: string;
  cpExp: 1 | 2 | 3 | 4 | 5;
}

function driveAvatarUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const fileMatch = trimmed.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (fileMatch?.[1]) {
    return `https://drive.google.com/thumbnail?id=${fileMatch[1]}&sz=w400`;
  }
  return "";
}

function cleanHandle(raw: string | undefined, platform: "codeforces" | "leetcode" | "codechef" | "geeksforgeeks" | "hackerrank"): string {
  const val = (raw ?? "").trim();
  if (!val) return "";
  const lower = val.toLowerCase();
  if (
    lower === "na" ||
    lower === "n/a" ||
    lower === "dont have" ||
    lower === "no started yet" ||
    lower === "not started yet" ||
    lower === "do not have profile" ||
    lower === "no account" ||
    lower.includes("/subscribe/") ||
    lower.includes("/contests/")
  ) {
    return "";
  }
  // Ignore URLs belonging to a different platform
  if (platform === "codeforces" && lower.includes("codechef.com")) return "";
  return normalizePlatformHandle(val.split("?")[0], platform);
}

function categoryFromCpExp(cpExp: number): PlayerCategory {
  if (cpExp >= 5) return "MARQUEE";
  if (cpExp === 4) return "ELITE";
  if (cpExp === 3) return "CHALLENGER";
  return "RISING_STAR";
}

const RAW_PARTICIPANTS: RawParticipantSeed[] = [
  // 2nd Year Students
  {
    name: "Syed Rayyan",
    avatarUrl: "",
    rollNumber: "106",
    year: 2,
    email: "syedryaaan@gmail.com",
    cf: "https://codeforces.com/profile/syedryaaan",
    lc: "https://leetcode.com/u/SYEDRAYYAN_1122/",
    cc: "https://www.codechef.com/users/syed_ryaaan",
    gfg: "https://www.geeksforgeeks.org/profile/syedryfwmb",
    hr: "https://www.hackerrank.com/profile/syedryaaan",
    cpExp: 4,
  },
  {
    name: "Utkarsh Patwa",
    avatarUrl: "https://drive.google.com/file/d/1yhI3diqNFkmsLM50SR930Kde2-xx9RLu/view?usp=sharing",
    rollNumber: "2502201530089",
    year: 2,
    email: "utkarshpatwa393@gmail.com",
    cf: "https://codeforces.com/profile/UTKARSHPATWA2026",
    lc: "https://leetcode.com/u/Utkarsh_Patwa2025/",
    cc: "https://www.codechef.com/users/utkarsh_patwa",
    gfg: "https://www.geeksforgeeks.org/profile/utkarshph25z",
    hr: "https://www.hackerrank.com/profile/utkarshpatwa393",
    cpExp: 1,
  },
  {
    name: "Udit Agarwal",
    avatarUrl: "https://drive.google.com/file/d/1NEajn80kjZ3zy1m5euhVwDXeMwA4I73Z/view?usp=sharing",
    rollNumber: "2502201530087",
    year: 2,
    email: "uditagarwal220@gmail.com",
    cf: "https://codeforces.com/profile/uditagarwal22",
    lc: "https://leetcode.com/u/udit_agarwal06/",
    cc: "https://www.codechef.com/users/udit_agarwal77",
    cpExp: 3,
  },
  {
    name: "Harsh Surana",
    avatarUrl: "https://drive.google.com/file/d/1CowdOmO_AfiqSb7QfRyQI1vqAsRjv8Ce/view?usp=sharing",
    rollNumber: "36",
    year: 2,
    email: "harshsuran2006@gmail.com",
    cf: "https://codeforces.com/profile/HarshSurana180",
    lc: "https://leetcode.com/u/Harsh-Surana/",
    cpExp: 5,
  },
  {
    name: "Anuj Sonkar",
    avatarUrl: "https://drive.google.com/file/d/15HvG_mvKLEjFkIa2iKo3bdf8TKun-JJG/view?usp=sharing",
    rollNumber: "2502200100018",
    year: 2,
    email: "anujsonkar12bicbly@gmail.com",
    cf: "https://codeforces.com/profile/anujcoder2615",
    lc: "https://leetcode.com/u/Anujsonkar/",
    cc: "https://www.codechef.com/users/algochef_1526",
    hr: "https://www.hackerrank.com/profile/anujsonkar12bic1",
    cpExp: 3,
  },
  {
    name: "Ayush Kumar Singh",
    avatarUrl: "https://drive.google.com/file/d/1L9et4FL9M0jp4kpBSf_XDWQRczHm-8yC/view?usp=sharing",
    rollNumber: "0021",
    year: 2,
    email: "ayushsingh1772004@gmail.com",
    cf: "https://codeforces.com/profile/ayushsingh1772004",
    lc: "https://leetcode.com/u/Ayush27930/",
    cc: "https://www.codechef.com/users/jolly_food_02",
    gfg: "https://www.geeksforgeeks.org/profile/ayushsingm8f7",
    hr: "https://www.hackerrank.com/profile/ayushsingh177201",
    cpExp: 5,
  },
  {
    name: "Kushagra Goel",
    avatarUrl: "",
    rollNumber: "250460",
    year: 2,
    email: "kushagragoelgg2006@gmail.com",
    cf: "https://codeforces.com/profile/Kushagra_goel",
    lc: "https://leetcode.com/u/Kushagra_Goel9900/",
    cc: "https://www.codechef.com/users/kushagra_goel0",
    hr: "https://www.hackerrank.com/profile/kushagragoelgg21",
    cpExp: 5,
  },
  {
    name: "Tushar Bhojwani",
    avatarUrl: "https://drive.google.com/file/d/1FGDFyrop90tMCCNBlb4HA-_Tu5hVWO2t/view?usp=sharing",
    rollNumber: "86",
    year: 2,
    email: "tusharbhojwani.99@gmail.com",
    cf: "https://codeforces.com/profile/tusharrr5",
    lc: "https://leetcode.com/u/tusharbhojwani07/",
    cpExp: 2,
  },
  {
    name: "Gautam Kumar",
    avatarUrl: "https://drive.google.com/file/d/1UZehGL1DG-_Yxr65dkHzDiXEId9FWMT1/view?usp=drive_link",
    rollNumber: "33",
    year: 2,
    email: "gautamkumar2020x@gmail.com",
    cf: "https://codeforces.com/profile/gautamkumar5471",
    lc: "https://leetcode.com/u/Gautam5471/",
    cc: "https://www.codechef.com/users/gautam_5471",
    cpExp: 3,
  },
  {
    name: "Samar Kumar",
    avatarUrl: "https://drive.google.com/file/d/1qSumjD2WT_sgGcEA-ZAbzwrcUEisyawN/view?usp=sharing",
    rollNumber: "2502201530072",
    year: 2,
    email: "ssamar.tech@gmail.com",
    cf: "samar4355",
    lc: "https://leetcode.com/u/samarkumar4355/",
    cc: "https://www.codechef.com/users/samar4355",
    gfg: "https://www.geeksforgeeks.org/profile/samarkum19mk",
    hr: "https://www.hackerrank.com/profile/samarkumar4355",
    cpExp: 5,
  },
  {
    name: "Prakhar Raj",
    avatarUrl: "https://drive.google.com/file/d/1e_RrEjuS1my8XIHxG76Sb92fZt8VUvz8/view?usp=sharing",
    rollNumber: "0059",
    year: 2,
    email: "prakharraj005@gmail.com",
    cf: "https://codeforces.com/profile/Stackforge-07",
    lc: "https://leetcode.com/u/Prakhar-11/",
    cc: "https://www.codechef.com/users/stackforge_11",
    cpExp: 3,
  },
  {
    name: "Anshu Raj Bisoyi",
    avatarUrl: "https://drive.google.com/file/d/1HTAMpI_O_w-vY6S2EXgJfsLakYvm1oDJ/view?usp=sharing",
    rollNumber: "15",
    year: 2,
    email: "anshurajbisoyi98@gmail.com",
    cf: "https://codeforces.com/profile/leetcode_joe",
    lc: "https://leetcode.com/u/leetcode_joe/",
    cc: "https://www.codechef.com/users/anshuraj1",
    gfg: "https://www.geeksforgeeks.org/profile/anshurajb4esr",
    hr: "https://www.hackerrank.com/profile/anshurajbisoyi98",
    cpExp: 4,
  },
  {
    name: "Anushka Singh",
    avatarUrl: "https://drive.google.com/file/d/1ox3-2wZPHz-L5O02UXTbGXu86j9G07KW/view?usp=sharing",
    rollNumber: "16",
    year: 2,
    email: "anushkageetasingh@gmail.com",
    cf: "https://codeforces.com/profile/anushkageetasingh",
    lc: "https://leetcode.com/u/leetcode_anu2025/",
    cpExp: 2,
  },
  {
    name: "Anand Yadav",
    avatarUrl: "https://drive.google.com/file/d/1LzNKqIHhtBTa1T5kP_yZfe_5FkIylWUb/view?usp=drivesdk",
    rollNumber: "11",
    year: 2,
    email: "anandyadav4046@gmail.com",
    cf: "https://codeforces.com/profile/reddot000111",
    lc: "https://leetcode.com/u/anand000111/",
    cc: "https://www.codechef.com/users/troop_time_55",
    gfg: "https://www.geeksforgeeks.org/profile/reddot0agk9",
    hr: "https://www.hackerrank.com/profile/anandyadav14",
    cpExp: 4,
  },
  {
    name: "Ayush Jaiswal",
    avatarUrl: "https://drive.google.com/file/d/1Sj7Uzda_Y2RXKKIaVkYN-jmy-i-zf1KZ/view?usp=drive_link",
    rollNumber: "20",
    year: 2,
    email: "kumarayush08757@gmail.com",
    cf: "https://codeforces.com/profile/JaiswalAYUSH-135",
    lc: "https://leetcode.com/u/Ayush123-A_A/",
    cc: "https://www.codechef.com/users/hustler_95",
    hr: "https://www.hackerrank.com/profile/kumarayush08757",
    cpExp: 3,
  },
  {
    name: "Saroj Vishwakarma",
    avatarUrl: "https://drive.google.com/file/d/1__JLjn3CnSlgWpJUsCgvZVU4-vC6I88K/view?usp=sharing",
    rollNumber: "2502201530074",
    year: 2,
    email: "saroj321r@gmail.com",
    cf: "https://codeforces.com/profile/im.saroj",
    lc: "https://leetcode.com/u/saroj_36/",
    cc: "https://www.codechef.com/users/saroj306",
    gfg: "https://www.geeksforgeeks.org/profile/saroj6ty7",
    hr: "https://www.hackerrank.com/profile/saroj321r",
    cpExp: 3,
  },
  {
    name: "Vamshi Yarragorla",
    avatarUrl: "https://drive.google.com/file/d/1z9yfkqXKqpUY4eByTeaMf5OaWgQz17Yd/view?usp=sharing",
    rollNumber: "2502201530090",
    year: 2,
    email: "yvamsihi858@gmail.com".replace("yvamsihi", "yvamshi"),
    cf: "https://codeforces.com/profile/vamshiyadav_0784",
    lc: "https://leetcode.com/u/VAMSHI_0784/",
    cc: "https://www.codechef.com/users/vamshi_029",
    gfg: "https://www.geeksforgeeks.org/profile/yarragorlavd8r",
    hr: "https://www.hackerrank.com/profile/vamshi_29",
    cpExp: 4,
  },

  // 1st Year Students
  {
    name: "Prince Nautiyal",
    avatarUrl: "https://drive.google.com/file/d/1nPFkZ1VnORTHgJUS1gLdLaDiIkKqSEFU/view?usp=sharing",
    rollNumber: "260436",
    year: 1,
    email: "princenautiyal92@gmail.com",
    cf: "https://codeforces.com/profile/prince4463",
    lc: "https://leetcode.com/u/princeprocoder3802/",
    cc: "https://www.codechef.com/users/nautiyal3802",
    cpExp: 2,
  },
  {
    name: "Harsh Keshri",
    avatarUrl: "https://drive.google.com/file/d/1iE-p2Dkrpce_WBTnk_3OnaYwVtbQg3nM/view?usp=drive_link",
    rollNumber: "260435",
    year: 1,
    email: "harshxkeshri7@gmail.com",
    cf: "https://codeforces.com/profile/Harsh_125701",
    lc: "https://leetcode.com/u/harsh125701/",
    hr: "https://www.hackerrank.com/profile/harshxkeshri",
    cpExp: 4,
  },
  {
    name: "Akhil Mishra",
    avatarUrl: "https://drive.google.com/file/d/1zbaYv3pyek0L7mAP6t6ZQcvAVmF-uwXU/view?usp=drive_link",
    rollNumber: "260450",
    year: 1,
    email: "akhilmishra293@gmail.com",
    cf: "https://codeforces.com/profile/akhilmishra293",
    lc: "https://leetcode.com/u/dbe17xUiiB/",
    hr: "https://www.hackerrank.com/profile/akhilmishra293",
    cpExp: 3,
  },
  {
    name: "Anjali Kumari",
    avatarUrl: "https://drive.google.com/file/d/1OT2G4ACbs2xBLv69GL09sodUJ61xyqAn/view?usp=drive_link",
    rollNumber: "260930",
    year: 1,
    email: "anjaliyadav24012008@gmail.com",
    cf: "https://codeforces.com/profile/Anjali_kumari2008",
    lc: "https://leetcode.com/u/anjali-kumari-s/",
    cc: "https://www.codechef.com/users/zeal_cow_02",
    hr: "https://www.hackerrank.com/profile/anjali_2401",
    cpExp: 5,
  },
  {
    name: "Sameer Dubey",
    avatarUrl: "https://drive.google.com/file/d/1Lr_PamvFupWGlqbPFJFlEMrwChYcBIEM/view?usp=drive_link",
    rollNumber: "260933",
    year: 1,
    email: "sameerdubey293595@gmail.com",
    cf: "https://codeforces.com/profile/sameerdubey573979",
    lc: "https://leetcode.com/u/sameerdubey867495/",
    cc: "https://www.codechef.com/users/heavy_elf_47",
    gfg: "https://www.geeksforgeeks.org/profile/sameerdub7h9f",
    hr: "https://www.hackerrank.com/profile/sameerdubey29351",
    cpExp: 1,
  },
  {
    name: "Tausif Raza",
    avatarUrl: "https://drive.google.com/file/d/1u0eao2eDw_R1G7UUuiiUXs_Z4mEK9S76/view?usp=sharing",
    rollNumber: "260444",
    year: 1,
    email: "rtausif392@gmail.com",
    cf: "traza8460",
    lc: "traza8460",
    cc: "traza8460",
    gfg: "traza8460",
    hr: "traza8460",
    cpExp: 3,
  },
  {
    name: "Aryan Jaggi",
    avatarUrl: "https://drive.google.com/file/d/1VFguYhwGtdNn5wvt610TXZEc6EFvmnSe/view?usp=sharing",
    rollNumber: "260422",
    year: 1,
    email: "aryanjaggi252321@gmail.com",
    cf: "https://codeforces.com/profile/AJBuilds",
    lc: "https://leetcode.com/u/AryanJaggi/",
    hr: "https://www.hackerrank.com/profile/aryanjaggi252321",
    cpExp: 1,
  },
  {
    name: "Ayush Kumar Singh (1st Yr)",
    avatarUrl: "https://drive.google.com/file/d/1bZlNktQehk_ivllmIwdyg4zwBac6m2kk/view?usp=drivesdk",
    rollNumber: "260409",
    year: 1,
    email: "ayushstudy153@gmail.com",
    cf: "ayushkrsingh_01",
    lc: "ayushneural_01",
    cc: "ayushkrsingh_1",
    hr: "ayushstudy153",
    cpExp: 5,
  },
  {
    name: "Akshat Jain",
    avatarUrl: "https://drive.google.com/file/d/1lAYVGFXTO3VEkCrU5HYMVvk6Zh7-jG0A/view?usp=sharing",
    rollNumber: "260130",
    year: 1,
    email: "aj2612009@gmail.com",
    cf: "https://codeforces.com/profile/Akshat_Jain-09",
    lc: "https://leetcode.com/u/Akshat_Jain2009/",
    cc: "https://www.codechef.com/users/akshatjain2009",
    hr: "https://www.hackerrank.com/profile/aj2612009",
    cpExp: 3,
  },
  {
    name: "Dhruv Kashyap",
    avatarUrl: "https://drive.google.com/file/d/1kYrQs1LGFbUirkZQ2-8PU1vyhNdd2b_P/view?usp=sharing",
    rollNumber: "260405",
    year: 1,
    email: "dktheprofessor@gmail.com",
    cf: "https://codeforces.com/profile/dktheprofessor",
    lc: "https://leetcode.com/u/LoxAQSTkqZ/",
    cc: "https://www.codechef.com/users/dktheprofessor",
    gfg: "https://www.geeksforgeeks.org/profile/dkthepro84yh",
    hr: "https://www.hackerrank.com/profile/dktheprofessor",
    cpExp: 1,
  },
  {
    name: "Bhavyam",
    avatarUrl: "https://drive.google.com/file/d/1m01LIHxW3PcDc-F-6PnsCo2VZLdtgykv/view?usp=drive_link",
    rollNumber: "260420",
    year: 1,
    email: "kaliabhavyam123@gmail.com",
    cf: "https://codeforces.com/profile/Bhavyam4808",
    lc: "https://leetcode.com/u/bhavyam4808/",
    cc: "https://www.codechef.com/users/bhavyam4808",
    gfg: "https://www.geeksforgeeks.org/profile/kaliabharjbg",
    hr: "https://www.hackerrank.com/profile/Bhavyam4808",
    cpExp: 3,
  },
  {
    name: "Shruti Sharma",
    avatarUrl: "https://drive.google.com/file/d/1Q8Qamj309QQspk2aODihzfI7DeanI7eQ/view?usp=sharing",
    rollNumber: "260423",
    year: 1,
    email: "shruti751000@gmail.com",
    cf: "https://codeforces.com/profile/shruti__sharma75",
    lc: "https://leetcode.com/u/shruti751000/",
    hr: "https://www.hackerrank.com/profile/shruti751000",
    cpExp: 1,
  },
  {
    name: "Chirushi Gupta",
    avatarUrl: "https://drive.google.com/file/d/1KpsNTWN09IjVilPvDWl_NDUKhcbWSufa/view?usp=drivesdk",
    rollNumber: "260408",
    year: 1,
    email: "chirushi07@gmail.com",
    cf: "https://codeforces.com/profile/Chirushi_07",
    lc: "https://leetcode.com/u/Chirushi07/",
    hr: "https://www.hackerrank.com/profile/chirushi07",
    cpExp: 1,
  },
  {
    name: "Hardik Kumar",
    avatarUrl: "https://drive.google.com/file/d/1GbJ6-gALomBGt2V6JZ7nDP3mdGYxwKKM/view?usp=drive_link",
    rollNumber: "260434",
    year: 1,
    email: "haraoct17@gmail.com",
    cf: "https://codeforces.com/profile/HardikKumar216",
    lc: "XUdhzN2JWh",
    cc: "https://www.codechef.com/users/blaze_rain_03",
    gfg: "https://www.geeksforgeeks.org/profile/haraobkjv",
    hr: "https://www.hackerrank.com/profile/hardik256",
    cpExp: 5,
  },
  {
    name: "Priya Patel",
    avatarUrl: "",
    rollNumber: "260427",
    year: 1,
    email: "priyachi89711@gmail.com",
    cf: "https://codeforces.com/profile/Priyachi_08",
    lc: "https://leetcode.com/u/Priya_Patel_01/",
    cc: "https://www.codechef.com/users/priyachi_08",
    hr: "https://www.hackerrank.com/profile/priyachi89711",
    cpExp: 2,
  },
  {
    name: "Chanakya Mishra",
    avatarUrl: "",
    rollNumber: "260417",
    year: 1,
    email: "chanakyamishra696@gmail.com",
    cf: "https://codeforces.com/profile/chanakya.mishra",
    lc: "https://leetcode.com/u/Chanakya_Mishra09/",
    cc: "https://www.codechef.com/users/rag_horse_30",
    gfg: "https://www.geeksforgeeks.org/profile/chanakyam6r6s",
    hr: "https://www.hackerrank.com/profile/mchanakya641",
    cpExp: 3,
  },
  {
    name: "Kunal Gaur",
    avatarUrl: "https://drive.google.com/file/d/1h4VoHNOZBU72dvViPxsvnI6nE-Kulttp/view?usp=drivesdk",
    rollNumber: "260565",
    year: 1,
    email: "canvag8@gmail.com",
    cf: "https://codeforces.com/profile/kunal_gaur",
    lc: "https://leetcode.com/u/KunalGaur_2511/",
    hr: "https://www.hackerrank.com/profile/gaurmotion1",
    cpExp: 1,
  },
  {
    name: "Aryan Chauhan",
    avatarUrl: "https://drive.google.com/file/d/1aYEx0Ivak_-7U4Hegl2TK6GLTm1IIg5Z/view?usp=drivesdk",
    rollNumber: "260419",
    year: 1,
    email: "aryanchauhan5336@gmail.com",
    cf: "NA",
    lc: "https://leetcode.com/u/aryanchauhan0503/",
    cpExp: 3,
  },
  {
    name: "Shreya Kumari",
    avatarUrl: "",
    rollNumber: "261048",
    year: 1,
    email: "shreyaverma4327@gmail.com",
    cf: "kaizen_shreya",
    lc: "codex_Shreya",
    cc: "knot_hawks_51",
    gfg: "shreyavebliw",
    hr: "shreyaverma4327",
    cpExp: 2,
  },
  {
    name: "Shiv Choudhary",
    avatarUrl: "https://drive.google.com/file/d/1BS9ci4HR_oClgQrGHIsmu0_8YV0zLN05/view?usp=drivesdk",
    rollNumber: "260406",
    year: 1,
    email: "choudharyshiv0910@gmail.com",
    cf: "N/A",
    lc: "https://leetcode.com/u/shiv_choudhary01/",
    cc: "N/A",
    gfg: "N/A",
    hr: "https://www.hackerrank.com/profile/choudharyshiv092",
    cpExp: 3,
  },
  {
    name: "Siddharth Sharma",
    avatarUrl: "https://drive.google.com/file/d/1NA1rh2F-n8bAteG_zOD3xv_4YiWFuEWf/view?usp=sharing",
    rollNumber: "260925",
    year: 1,
    email: "sidd.officelink@gmail.com",
    cf: "https://codeforces.com/profile/siddharth.dmg",
    lc: "https://leetcode.com/u/the-siddharth-sharma/",
    cc: "https://www.codechef.com/users/siddharth_dmg",
    gfg: "https://www.geeksforgeeks.org/profile/siddoffi11ou",
    hr: "https://www.hackerrank.com/profile/dino528",
    cpExp: 4,
  },
  {
    name: "Rishav Ranjan",
    avatarUrl: "https://drive.google.com/file/d/1QmiuF1OwTH-9l2jOP8N6OCBC7jfswt9z/view?usp=drivesdk",
    rollNumber: "260441",
    year: 1,
    email: "rishavranjankr2006@gmail.com",
    cf: "https://codeforces.com/profile/RishavRanjan_90",
    lc: "https://leetcode.com/u/rishavranjan_1106/",
    hr: "https://www.hackerrank.com/profile/rishavgiri1106",
    cpExp: 3,
  },
  {
    name: "Amit Tiwary",
    avatarUrl: "https://drive.google.com/file/d/1eIcSo7GeOByfsHocXnhNDxs4rARPTMvh/view?usp=share_link",
    rollNumber: "260936",
    year: 1,
    email: "hack.amittiwary84@gmail.com",
    cf: "https://codeforces.com/profile/hack.amittiwary84",
    lc: "https://leetcode.com/u/24BnjjoYZ1/",
    cpExp: 3,
  },
  {
    name: "Shivansh Singh Pokhariya",
    avatarUrl: "",
    rollNumber: "260451",
    year: 1,
    email: "shivvpokhariya@gmail.com",
    cf: "https://codeforces.com/profile/shivvpokhariya",
    lc: "https://leetcode.com/u/shivvpokhariya/",
    hr: "https://www.hackerrank.com/profile/shivvpokhariya",
    cpExp: 2,
  },
  {
    name: "Shaurya Taliyan",
    avatarUrl: "https://drive.google.com/file/d/1AgFt6tGVQhEpXpJpmpmYXKVhNoHw8MQE/view?usp=sharing",
    rollNumber: "260416",
    year: 1,
    email: "taliyanshaurya@gmail.com",
    cf: "https://codeforces.com/profile/ShauryaTaliyan",
    lc: "https://leetcode.com/u/nfOOokrGMp/",
    hr: "https://www.hackerrank.com/profile/taliyanshaurya",
    cpExp: 1,
  },
  {
    name: "Sudhanshu Kumar Gupta",
    avatarUrl: "",
    rollNumber: "260454",
    year: 1,
    email: "sudhanshu91730@gmail.com",
    cf: "https://codeforces.com/profile/Sudh91730",
    lc: "https://leetcode.com/u/Sudh91730/",
    cc: "https://www.codechef.com/users/sudh91730",
    gfg: "https://www.geeksforgeeks.org/profile/sudhanshunp1",
    hr: "https://www.hackerrank.com/profile/sudhanshu91730",
    cpExp: 3,
  },
  {
    name: "Ripuhan Jawla",
    avatarUrl: "https://drive.google.com/file/d/1j5xa8LfeXpkV71z1NV88t2cG8cR7BStA/view?usp=sharing",
    rollNumber: "260584",
    year: 1,
    email: "ripuhanjawla2025@gmail.com",
    cf: "https://codeforces.com/profile/ripuhanjawla",
    lc: "https://leetcode.com/u/Ripuhanjawla/",
    hr: "https://www.hackerrank.com/profile/ripuhan2025",
    cpExp: 4,
  },
  {
    name: "Lara Kumar",
    avatarUrl: "https://drive.google.com/file/d/17qWW_gZHbvnK0fz9s8vBQDiMj5n74Rlg/view?usp=drivesdk",
    rollNumber: "260452",
    year: 1,
    email: "larakr.0408@gmail.com",
    cf: "https://codeforces.com/profile/Lara1223",
    lc: "https://leetcode.com/u/Lara1423/",
    cc: "https://www.codechef.com/users/lara_kr_22",
    gfg: "https://www.geeksforgeeks.org/profile/larakrwpwr",
    hr: "https://www.hackerrank.com/profile/larakr_0408",
    cpExp: 3,
  },
  {
    name: "Radhika Sahay",
    avatarUrl: "",
    rollNumber: "260429",
    year: 1,
    email: "radhikasahay07@gmail.com",
    cf: "https://codeforces.com/profile/Radhika_Sahay",
    lc: "https://leetcode.com/u/radhikasahay/",
    cpExp: 3,
  },
  {
    name: "Omkar",
    avatarUrl: "https://drive.google.com/file/d/1Ygun1Pk7Ix_3M5h83TG1mKwUr0EOHLnf/view?usp=sharing",
    rollNumber: "260737",
    year: 1,
    email: "omkar123pirates@gmail.com",
    cf: "https://codeforces.com/profile/omkar_x_",
    lc: "https://leetcode.com/u/WLOPhzJIXN/",
    hr: "https://www.hackerrank.com/profile/omkar123pirates",
    cpExp: 1,
  },
  {
    name: "Anshu Yadav",
    avatarUrl: "https://drive.google.com/file/d/1YNV3hi1dWgGw5SH0oL_KvPpbV_25jv8z/view?usp=sharing",
    rollNumber: "260730",
    year: 1,
    email: "anshu10648@gmail.com",
    cf: "https://codeforces.com/profile/Anshu.GGXTech",
    lc: "https://leetcode.com/u/Anshu_GGXTech/",
    cc: "https://www.codechef.com/users/anshuggxtech",
    gfg: "https://www.geeksforgeeks.org/profile/anshuggxtech",
    hr: "https://www.hackerrank.com/profile/ANSHU_GGXTECH",
    cpExp: 5,
  },
  {
    name: "Ayush Yadav",
    avatarUrl: "https://drive.google.com/file/d/1cMocDrkrbwpyXOkPLnApKiJrlgOPVAMz/view?usp=drive_link",
    rollNumber: "260863",
    year: 1,
    email: "ayush19032007@gmail.com",
    cf: "ayushyadav7",
    lc: "https://leetcode.com/u/EgU03uONu0/",
    hr: "https://www.hackerrank.com/profile/ayush19032007",
    cpExp: 4,
  },
  {
    name: "Anup Gupta",
    avatarUrl: "https://drive.google.com/file/d/1wTj8w-KGh-WEF762ZxkNy04Ey1-_gTm3/view?usp=sharing",
    rollNumber: "260731",
    year: 1,
    email: "arcvs2024@gmail.com",
    cf: "https://codeforces.com/profile/anupGPTA",
    lc: "https://leetcode.com/u/anoop__guptaaa/",
    cc: "https://www.codechef.com/users/avid_grand_48",
    hr: "https://www.hackerrank.com/profile/anup_fr",
    cpExp: 4,
  },
  {
    name: "Harsh Singh",
    avatarUrl: "https://drive.google.com/file/d/1k3RnDzLxw_ws-z7JSVzT9mwCwe1N6zZG/view?usp=drivesdk",
    rollNumber: "260430",
    year: 1,
    email: "harsh5217a@gmail.com",
    cf: "https://codeforces.com/profile/harsh5217a",
    lc: "https://leetcode.com/u/harsh5217/",
    cc: "https://www.codechef.com/users/skulk_spark_24",
    hr: "https://www.hackerrank.com/profile/harsh5217a",
    cpExp: 4,
  },
  {
    name: "Archit Sharma",
    avatarUrl: "https://drive.google.com/file/d/1zIus3keHHyTV3SSa2dw6tVi1A37EH-uk/view?usp=sharing",
    rollNumber: "260437",
    year: 1,
    email: "tanajhi16@gmail.com",
    lc: "https://leetcode.com/u/lz5FPo6ZgM/",
    hr: "https://www.hackerrank.com/profile/tanajhi16",
    cpExp: 1,
  },
  {
    name: "Mayank Raj",
    avatarUrl: "",
    rollNumber: "33204",
    year: 1,
    email: "mayankchoubey700@gmail.com",
    cf: "https://codeforces.com/profile/mayankchoubey",
    lc: "https://leetcode.com/u/Mayank_choubeyy/",
    hr: "https://www.hackerrank.com/profile/mayankchoubey700",
    cpExp: 5,
  },
  {
    name: "Shreyash Tripathi",
    avatarUrl: "https://drive.google.com/file/d/1QEYOIg9J5TuB22U1aVTAQPzQlWECptnL/view?usp=share_link",
    rollNumber: "260529",
    year: 1,
    email: "s35928455@gmail.com",
    cf: "https://codeforces.com/profile/_Shreyash22882",
    lc: "https://leetcode.com/u/ShreyashTripathi/",
    hr: "@s35928455",
    cpExp: 4,
  },
  {
    name: "Shivangi",
    avatarUrl: "",
    rollNumber: "260523",
    year: 1,
    email: "shivangitech18@gmail.com",
    cf: "https://codeforces.com/profile/shivangitech18",
    lc: "trownech234",
    cc: "trip_zephyr_54",
    gfg: "shiva2007",
    hr: "@shivangitech18",
    cpExp: 4,
  },
  {
    name: "Rupam Gupta",
    avatarUrl: "https://drive.google.com/file/d/1BH8k2Sx7K3KtGBaI9tjrct9lh_sVpo8A/view?usp=drive_link",
    rollNumber: "260647",
    year: 1,
    email: "rupamgupta9648@gmail.com",
    cf: "https://codeforces.com/profile/rupamgupta9648",
    lc: "https://leetcode.com/u/rupam_12/",
    cc: "https://www.codechef.com/users/worm_space_72",
    gfg: "https://www.geeksforgeeks.org/profile/rupamgupyq2x",
    hr: "https://www.hackerrank.com/profile/rupamgupta9648",
    cpExp: 1,
  },
  {
    name: "Sunny Kumar",
    avatarUrl: "https://drive.google.com/file/d/1kmgvhMgQRkJqCzTEEQDieAkderKGh8qM/view?usp=drivesdk",
    rollNumber: "260943",
    year: 1,
    email: "ksunnyprime909113@gmail.com",
    cf: "https://codeforces.com/profile/thunderboltprime74556",
    lc: "https://leetcode.com/u/yjWjDcmEMZ/",
    cpExp: 3,
  },
  {
    name: "Krishna Chaurasiya",
    avatarUrl: "https://drive.google.com/file/d/1kXXfNWB1SdMstQZutQSxLUA5V2CHlV7x/view?usp=sharing",
    rollNumber: "260733",
    year: 1,
    email: "krishna8400302704@gmail.com",
    cf: "https://codeforces.com/profile/krishnachaurasiya2030",
    lc: "https://leetcode.com/u/krishnamirai2008/",
    cpExp: 2,
  },
  {
    name: "Adarsh Kumar Singh",
    avatarUrl: "https://drive.google.com/file/d/1D5H8q8-krfLAxKNhV1R0wVpnvUkGOQEe/view?usp=drive_link",
    rollNumber: "260939",
    year: 1,
    email: "aadrshsingh456@gmail.com",
    cf: "https://codeforces.com/profile/AdarshSingh07",
    lc: "https://leetcode.com/u/adarshsingh_07/",
    cpExp: 5,
  },
  {
    name: "Abhijeet Singh",
    avatarUrl: "https://drive.google.com/file/d/1ySU1jW9j2OKFDceRvlgo2FtnhqP4zO5v/view?usp=drive_link",
    rollNumber: "260531",
    year: 1,
    email: "abhijeet2850a@gmail.com",
    cf: "https://codeforces.com/profile/abhijeet2850a",
    lc: "https://leetcode.com/u/abhijeet-singh-07/",
    hr: "https://www.hackerrank.com/profile/abhijeet2850a",
    cpExp: 3,
  },
  {
    name: "Piyush Kumar",
    avatarUrl: "https://drive.google.com/file/d/1NG-jMJLdz8LKMn-kWsTRW6FYuaLPEKlk/view?usp=drive_link",
    rollNumber: "260410",
    year: 1,
    email: "piyushkumar5498818@gmail.com",
    cf: "https://codeforces.com/profile/Pyux.kr",
    lc: "https://leetcode.com/u/Piyuzh_Kr/",
    cpExp: 2,
  },
  {
    name: "Shreyashi Agrawal",
    avatarUrl: "https://drive.google.com/file/d/1glhnhjuksab6sahgCaYFqE2k8W57fUow/view",
    rollNumber: "260532",
    year: 1,
    email: "twinkleagrawal15jan@gmail.com",
    cf: "https://codeforces.com/profile/twinkleagrawal15jan",
    lc: "https://leetcode.com/u/M2tYvYroL5/",
    cc: "https://www.codechef.com/users/shreyashi_09",
    gfg: "https://www.geeksforgeeks.org/profile/twinkleagrs9zo",
    hr: "https://www.hackerrank.com/profile/shreyashi15",
    cpExp: 2,
  },
  {
    name: "Saksham Gusain",
    avatarUrl: "https://drive.google.com/file/d/1EF06aqPzErEOnCgOh3CtsAYljHW2BWCQ/view?usp=drivesdk",
    rollNumber: "260445",
    year: 1,
    email: "sakshamgusain002@gmail.com",
    cf: "https://codeforces.com/profile/saksham_gusain",
    lc: "https://leetcode.com/u/SAKSHAM_GUSAIN/",
    cpExp: 1,
  },
  {
    name: "Ritika Saklan",
    avatarUrl: "https://drive.google.com/file/d/1Tx4zAD36TCtYoZl8djRrAI8lPU5olsgQ/view?usp=drive_link",
    rollNumber: "260412",
    year: 1,
    email: "ritikasaklan@gmail.com",
    cc: "https://www.codechef.com/users/gold_ring_45",
    gfg: "https://www.geeksforgeeks.org/profile/ritikaskge7",
    hr: "https://www.hackerrank.com/profile/ritikasaklan",
    cpExp: 5,
  },
  {
    name: "Siddharth Singh",
    avatarUrl: "https://drive.google.com/file/d/1utJYlsOLt2LjIYPBQBIu-GXowQRLFeo4/view?usp=drivesdk",
    rollNumber: "260952",
    year: 1,
    email: "siddharthyt52@gmail.com",
    hr: "Siddharthyt52",
    cpExp: 1,
  },
  {
    name: "Adarsh Kumar",
    avatarUrl: "https://drive.google.com/file/d/1jyKV2QKg5gclGQNcC7onbqiz50GbsvRp/view?usp=drive_link",
    rollNumber: "260449",
    year: 1,
    email: "kadarsh25176@gmail.com",
    cf: "https://codeforces.com/profile/Adarsh_21213",
    lc: "https://leetcode.com/u/Adarshkumar_89/",
    hr: "https://www.hackerrank.com/profile/adarsh25176",
    cpExp: 2,
  },
  {
    name: "Shwetank",
    avatarUrl: "",
    rollNumber: "",
    year: 1,
    email: "shwetanks860@gmail.com",
    hr: "https://www.hackerrank.com/profile/shwetanks860",
    cpExp: 1,
  },
  {
    name: "Kumar Gaurav",
    avatarUrl: "https://drive.google.com/file/d/1c30BrUt0nkcjCwnC-V8-Pm_x2n_XIq-X/view?usp=drivesdk",
    rollNumber: "260734",
    year: 1,
    email: "jaishwalgaurav253@gmail.com",
    cf: "https://codeforces.com/profile/Kumar__Gaurav2005",
    lc: "_Kumargaurav",
    cpExp: 1,
  },
  {
    name: "Yash Patel",
    avatarUrl: "",
    rollNumber: "260929",
    year: 1,
    email: "yashpatel.63070@gmail.com",
    lc: "Yash_core",
    cc: "yashdev6767",
    gfg: "yashpate48ou",
    hr: "YashDev6767",
    cpExp: 1,
  },
  {
    name: "Suhani Kumari Singh",
    avatarUrl: "",
    rollNumber: "260526",
    year: 1,
    email: "suhanicse06@gmail.com",
    cf: "https://codeforces.com/profile/suhanisingh_1004",
    lc: "https://leetcode.com/u/suhani_kumari_singh/",
    cc: "https://www.codechef.com/users/heavy_hyena_76",
    hr: "https://www.hackerrank.com/profile/suhani1004",
    cpExp: 3,
  },
  {
    name: "Saket Anand",
    avatarUrl: "https://drive.google.com/file/d/1i-GgYAmV8kX74_zNrcaJwL2TMgAcVMa7/view?usp=drivesdk",
    rollNumber: "260448",
    year: 1,
    email: "saketanand200911@gmail.com",
    lc: "https://leetcode.com/u/v5afk6WhTR/",
    cc: "https://www.codechef.com/users/colony_rose_54/",
    cpExp: 3,
  },
];

const MARQUEE_NAMES = new Set([
  "kushagra goel",
  "anjali kumari",
  "prakhar raj",
  "ayush kumar singh",
]);

const ELITE_NAMES = new Set([
  "udit agarwal",
  "gautam kumar",
  "samar kumar",
  "anand yadav",
  "anshu raj bisoyi",
  "saroj vishwakarma",
  "ayush jaiswal",
  "utkarsh patwa",
  "vamshi yarragorla",
  "anushka singh",
  "syed rayyan",
  "anuj sonkar",
  "harsh surana",
  "tushar bhojwani",
  "priya patel",
  "piyush kumar",
  "anshu yadav",
  "suhani kumari singh",
  "lara kumar",
  "shaurya taliyan",
  "ayush kumar singh (1st yr)",
  "bhavyam",
  "chanakya mishra",
  "archit sharma",
  "shwetank",
]);

const CHALLENGER_NAMES = new Set([
  "anup gupta",
  "prince nautiyal",
  "dhruv kashyap",
  "sameer dubey",
  "siddharth sharma",
  "akshat jain",
  "harsh keshri",
  "sudhanshu kumar gupta",
  "shreyash tripathi",
  "hardik kumar",
  "shivansh singh pokhariya",
  "saksham gusain",
  "saket anand",
  "harsh singh",
  "shreyashi agrawal",
  "tausif raza",
  "krishna chaurasiya",
  "rishav ranjan",
  "sunny kumar",
  "aryan chauhan",
  "amit tiwary",
  "omkar",
  "abhijeet singh",
  "aryan jaggi",
  "mayank raj",
]);

function categoryForSeedParticipant(name: string, cpExp: number) {
  const key = name.trim().toLowerCase();
  if (MARQUEE_NAMES.has(key)) return "MARQUEE" as const;
  if (ELITE_NAMES.has(key)) return "ELITE" as const;
  if (CHALLENGER_NAMES.has(key)) return "CHALLENGER" as const;
  if (cpExp >= 0) return "RISING_STAR" as const;
  return categoryFromCpExp(cpExp);
}

async function seedParticipants() {
  await connectDB();

  const defaultPassHash = await bcrypt.hash("KaizenPlayer123!", 10);

  await withTransaction(async (tx) => {
    // Clear existing participants, auctions, bids, and stats so the roster reflects the real seeded cohort cleanly
    await tx.query("DELETE FROM bids");
    await tx.query("DELETE FROM auctions");
    await tx.query("DELETE FROM platform_stats");
    await tx.query("DELETE FROM participant_profiles");
    await tx.query("DELETE FROM users WHERE role = 'PARTICIPANT'");
    await tx.query("UPDATE owner_wallets SET acquired_count = 0, reserved_balance = 0, total_spent = 0, balance = initial_balance, updated_at = NOW()");

    for (let idx = 0; idx < RAW_PARTICIPANTS.length; idx++) {
      const p = RAW_PARTICIPANTS[idx];
      const email = p.email.trim().toLowerCase();
      const participantCode = `KZ-${String(idx + 1).padStart(3, "0")}`;
      const category = categoryForSeedParticipant(p.name, p.cpExp);
      const basePrice = getBasePriceForCategory(category);
      const yearLabel = p.year === 1 ? "1st Year" : "2nd Year";
      const bioParts = [yearLabel];
      if (p.rollNumber) bioParts.push(`Roll ${p.rollNumber}`);
      bioParts.push(`CP Experience ${p.cpExp}/5`);
      const bio = bioParts.join(" · ");

      const userRes = await tx.query<{ id: string }>(
        `INSERT INTO users (name, email, password_hash, role, is_active)
         VALUES ($1, $2, $3, 'PARTICIPANT', TRUE)
         RETURNING id`,
        [p.name, email, defaultPassHash]
      );

      await tx.query(
        `INSERT INTO participant_profiles (
           user_id, participant_id, display_name, avatar, bio,
           codeforces_handle, codechef_handle, leetcode_handle, hackerrank_handle, gfg_handle,
           year, category, base_price, profile_verified, auction_status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, TRUE, 'AVAILABLE')`,
        [
          userRes.rows[0].id,
          participantCode,
          p.name,
          driveAvatarUrl(p.avatarUrl),
          bio,
          cleanHandle(p.cf, "codeforces"),
          cleanHandle(p.cc, "codechef"),
          cleanHandle(p.lc, "leetcode"),
          cleanHandle(p.hr, "hackerrank"),
          cleanHandle(p.gfg, "geeksforgeeks"),
          p.year,
          category,
          basePrice,
        ]
      );
    }
  });

  const summary = await query<{ category: string; year: number; count: string }>(
    `SELECT category, year, COUNT(*)::text AS count
     FROM participant_profiles
     GROUP BY category, year
     ORDER BY year, category`
  );
  console.log(`Seeded ${RAW_PARTICIPANTS.length} participants:`);
  console.table(summary.rows);

  await disconnectDB();
}

seedParticipants().catch((err) => {
  console.error("Participant seed failed:", err);
  process.exit(1);
});
