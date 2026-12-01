import { connectDB, disconnectDB, query } from "../config/db.js";

interface CpRankingRow {
  email?: string;
  name: string;
  cfRating: number;
  cfSolved: number;
  lcRating: number;
  lcSolved: number;
  ccRating: number;
  ccSolved: number;
  finalScore: number;
}

const CP_RANKING_ROWS: CpRankingRow[] = [
  { name: "Kushagra Goel", cfRating: 1055, cfSolved: 179, lcRating: 1433, lcSolved: 322, ccRating: 1332, ccSolved: 115, finalScore: 94.19371811 },
  { email: "ayushsingh1772004@gmail.com", name: "Ayush Kumar Singh (2nd year)", cfRating: 924, cfSolved: 26, lcRating: 1414, lcSolved: 174, ccRating: 1363, ccSolved: 96, finalScore: 72.17377505 },
  { name: "Udit Agarwal", cfRating: 811, cfSolved: 55, lcRating: 1442, lcSolved: 155, ccRating: 1214, ccSolved: 99, finalScore: 70.17940329 },
  { name: "Anjali kumari", cfRating: 884, cfSolved: 67, lcRating: 1303, lcSolved: 310, ccRating: 1066, ccSolved: 43, finalScore: 68.58363203 },
  { name: "Gautam Kumar", cfRating: 688, cfSolved: 108, lcRating: 1375, lcSolved: 235, ccRating: 1051, ccSolved: 53, finalScore: 66.30153751 },
  { name: "Prakhar Raj", cfRating: 787, cfSolved: 186, lcRating: 0, lcSolved: 246, ccRating: 1247, ccSolved: 72, finalScore: 62.63586046 },
  { name: "Samar Kumar", cfRating: 729, cfSolved: 152, lcRating: 1369, lcSolved: 248, ccRating: 240, ccSolved: 54, finalScore: 60.56919367 },
  { name: "Anand Yadav", cfRating: 918, cfSolved: 52, lcRating: 1329, lcSolved: 262, ccRating: 240, ccSolved: 59, finalScore: 58.20479455 },
  { name: "ANSHU RAJ BISOYI", cfRating: 872, cfSolved: 58, lcRating: 0, lcSolved: 175, ccRating: 1134, ccSolved: 66, finalScore: 49.94086949 },
  { name: "Saroj Vishwakarma", cfRating: 784, cfSolved: 22, lcRating: 0, lcSolved: 188, ccRating: 990, ccSolved: 60, finalScore: 44.31178621 },
  { name: "Ayush Jaiswal", cfRating: 666, cfSolved: 92, lcRating: 0, lcSolved: 154, ccRating: 1064, ccSolved: 48, finalScore: 44.28954403 },
  { name: "Utkarsh Patwa", cfRating: 776, cfSolved: 19, lcRating: 0, lcSolved: 172, ccRating: 810, ccSolved: 80, finalScore: 43.86465606 },
  { name: "VAMSHI YARRAGORLA", cfRating: 692, cfSolved: 95, lcRating: 0, lcSolved: 152, ccRating: 977, ccSolved: 47, finalScore: 43.5781236 },
  { name: "Anushka Singh", cfRating: 932, cfSolved: 263, lcRating: 0, lcSolved: 225, ccRating: 0, ccSolved: 0, finalScore: 43.0361681 },
  { name: "SYED RAYYAN", cfRating: 947, cfSolved: 13, lcRating: 0, lcSolved: 159, ccRating: 1004, ccSolved: 44, finalScore: 42.66779872 },
  { name: "Anuj Sonkar", cfRating: 717, cfSolved: 24, lcRating: 0, lcSolved: 149, ccRating: 240, ccSolved: 78, finalScore: 34.79919277 },
  { name: "Harsh Surana", cfRating: 801, cfSolved: 86, lcRating: 0, lcSolved: 169, ccRating: 0, ccSolved: 0, finalScore: 26.85137707 },
  { name: "Tushar Bhojwani", cfRating: 849, cfSolved: 10, lcRating: 0, lcSolved: 115, ccRating: 0, ccSolved: 0, finalScore: 19.99841679 },
  { name: "Priya Patel", cfRating: 382, cfSolved: 18, lcRating: 0, lcSolved: 26, ccRating: 0, ccSolved: 69, finalScore: 18.52119524 },
  { name: "Anup Gupta", cfRating: 0, cfSolved: 1, lcRating: 0, lcSolved: 10, ccRating: 0, ccSolved: 67, finalScore: 10.29111463 },
  { name: "Prince Nautiyal", cfRating: 0, cfSolved: 0, lcRating: 0, lcSolved: 9, ccRating: 0, ccSolved: 47, finalScore: 7.277432712 },
  { name: "Piyush Kumar", cfRating: 361, cfSolved: 16, lcRating: 0, lcSolved: 9, ccRating: 0, ccSolved: 0, finalScore: 7.182781787 },
  { name: "Dhruv Kashyap", cfRating: 0, cfSolved: 0, lcRating: 0, lcSolved: 2, ccRating: 0, ccSolved: 42, finalScore: 6.19047619 },
  { name: "Anshu Yadav", cfRating: 0, cfSolved: 1, lcRating: 0, lcSolved: 11, ccRating: 0, ccSolved: 34, finalScore: 5.560265766 },
  { name: "Suhani Kumari Singh", cfRating: 0, cfSolved: 1, lcRating: 0, lcSolved: 9, ccRating: 0, ccSolved: 22, finalScore: 3.717615663 },
  { name: "Lara Kumar", cfRating: 0, cfSolved: 1, lcRating: 0, lcSolved: 2, ccRating: 0, ccSolved: 21, finalScore: 3.210369286 },
  { name: "Sameer Dubey", cfRating: 0, cfSolved: 1, lcRating: 0, lcSolved: 7, ccRating: 0, ccSolved: 17, finalScore: 2.889458313 },
  { name: "Siddharth Sharma", cfRating: 0, cfSolved: 3, lcRating: 0, lcSolved: 5, ccRating: 0, ccSolved: 12, finalScore: 2.188043675 },
  { name: "Akshat Jain", cfRating: 0, cfSolved: 1, lcRating: 0, lcSolved: 7, ccRating: 0, ccSolved: 10, finalScore: 1.874965559 },
  { name: "Harsh Keshri", cfRating: 0, cfSolved: 2, lcRating: 0, lcSolved: 17, ccRating: 0, ccSolved: 0, finalScore: 1.006659897 },
  { name: "Sudhanshu Kumar Gupta", cfRating: 0, cfSolved: 1, lcRating: 0, lcSolved: 7, ccRating: 0, ccSolved: 4, finalScore: 1.005400342 },
  { name: "Shaurya Taliyan", cfRating: 0, cfSolved: 1, lcRating: 0, lcSolved: 17, ccRating: 0, ccSolved: 0, finalScore: 0.9432885404 },
  { email: "ayushstudy153@gmail.com", name: "Ayush Kumar Singh (1st year)", cfRating: 0, cfSolved: 7, lcRating: 0, lcSolved: 8, ccRating: 0, ccSolved: 0, finalScore: 0.857678168 },
  { name: "Shivansh Singh Pokhariya", cfRating: 0, cfSolved: 0, lcRating: 0, lcSolved: 15, ccRating: 0, ccSolved: 0, finalScore: 0.7763975155 },
  { name: "Bhavyam", cfRating: 0, cfSolved: 0, lcRating: 0, lcSolved: 6, ccRating: 0, ccSolved: 3, finalScore: 0.7453416149 },
  { name: "Chanakya Mishra", cfRating: 0, cfSolved: 5, lcRating: 0, lcSolved: 8, ccRating: 0, ccSolved: 0, finalScore: 0.7309354557 },
  { name: "Harsh singh", cfRating: 0, cfSolved: 1, lcRating: 0, lcSolved: 0, ccRating: 0, ccSolved: 4, finalScore: 0.6430815011 },
  { name: "Shreyash Tripathi", cfRating: 0, cfSolved: 1, lcRating: 0, lcSolved: 11, ccRating: 0, ccSolved: 0, finalScore: 0.6327295342 },
  { name: "SAKSHAM GUSAIN", cfRating: 0, cfSolved: 1, lcRating: 0, lcSolved: 11, ccRating: 0, ccSolved: 0, finalScore: 0.6327295342 },
  { name: "Shreyashi Agrawal", cfRating: 0, cfSolved: 3, lcRating: 0, lcSolved: 7, ccRating: 0, ccSolved: 0, finalScore: 0.552432909 },
  { name: "Tausif Raza", cfRating: 0, cfSolved: 1, lcRating: 0, lcSolved: 6, ccRating: 0, ccSolved: 0, finalScore: 0.3739303624 },
  { name: "Krishna Chaurasiya", cfRating: 0, cfSolved: 0, lcRating: 0, lcSolved: 7, ccRating: 0, ccSolved: 0, finalScore: 0.3623188406 },
  { name: "Rishav Ranjan", cfRating: 0, cfSolved: 1, lcRating: 0, lcSolved: 5, ccRating: 0, ccSolved: 0, finalScore: 0.322170528 },
  { name: "sunny kumar", cfRating: 0, cfSolved: 1, lcRating: 0, lcSolved: 4, ccRating: 0, ccSolved: 0, finalScore: 0.2704106936 },
  { email: "aryanchauhan5336@gmail.com", name: "Aryan", cfRating: 0, cfSolved: 0, lcRating: 0, lcSolved: 5, ccRating: 0, ccSolved: 0, finalScore: 0.2587991718 },
  { email: "hack.amittiwary84@gmail.com", name: "Amit", cfRating: 0, cfSolved: 0, lcRating: 0, lcSolved: 5, ccRating: 0, ccSolved: 0, finalScore: 0.2587991718 },
  { name: "Saket anand", cfRating: 0, cfSolved: 0, lcRating: 0, lcSolved: 5, ccRating: 0, ccSolved: 0, finalScore: 0.2587991718 },
  { name: "Omkar", cfRating: 0, cfSolved: 1, lcRating: 0, lcSolved: 3, ccRating: 0, ccSolved: 0, finalScore: 0.2186508593 },
  { name: "Abhijeet Singh", cfRating: 0, cfSolved: 1, lcRating: 0, lcSolved: 3, ccRating: 0, ccSolved: 0, finalScore: 0.2186508593 },
  { name: "Archit Sharma", cfRating: 0, cfSolved: 0, lcRating: 0, lcSolved: 4, ccRating: 0, ccSolved: 0, finalScore: 0.2070393375 },
  { name: "Aryan Jaggi", cfRating: 0, cfSolved: 1, lcRating: 0, lcSolved: 2, ccRating: 0, ccSolved: 0, finalScore: 0.1668910249 },
  { name: "Mayank Raj", cfRating: 0, cfSolved: 1, lcRating: 0, lcSolved: 2, ccRating: 0, ccSolved: 0, finalScore: 0.1668910249 },
  { name: "Kumar Gaurav", cfRating: 0, cfSolved: 0, lcRating: 0, lcSolved: 2, ccRating: 0, ccSolved: 0, finalScore: 0.1035196687 },
  { name: "Hardik Kumar", cfRating: 0, cfSolved: 1, lcRating: 0, lcSolved: 0, ccRating: 0, ccSolved: 0, finalScore: 0.06337135615 },
  { name: "Chirushi Gupta", cfRating: 0, cfSolved: 0, lcRating: 0, lcSolved: 1, ccRating: 0, ccSolved: 0, finalScore: 0.05175983437 },
  { name: "Kunal gaur", cfRating: 0, cfSolved: 0, lcRating: 0, lcSolved: 1, ccRating: 0, ccSolved: 0, finalScore: 0.05175983437 },
  { name: "Shiv Choudhary", cfRating: 0, cfSolved: 0, lcRating: 0, lcSolved: 1, ccRating: 0, ccSolved: 0, finalScore: 0.05175983437 },
  { name: "Ayush Yadav", cfRating: 0, cfSolved: 0, lcRating: 0, lcSolved: 1, ccRating: 0, ccSolved: 0, finalScore: 0.05175983437 },
  { name: "Shivangi", cfRating: 0, cfSolved: 0, lcRating: 0, lcSolved: 1, ccRating: 0, ccSolved: 0, finalScore: 0.05175983437 },
  { email: "rupamgupta9648@gmail.com", name: "Rupam", cfRating: 0, cfSolved: 0, lcRating: 0, lcSolved: 1, ccRating: 0, ccSolved: 0, finalScore: 0.05175983437 },
  { name: "Yash Patel", cfRating: 0, cfSolved: 0, lcRating: 0, lcSolved: 1, ccRating: 0, ccSolved: 0, finalScore: 0.05175983437 },
  { name: "Akhil Mishra", cfRating: 0, cfSolved: 0, lcRating: 0, lcSolved: 0, ccRating: 0, ccSolved: 0, finalScore: 0 },
  { name: "Shruti Sharma", cfRating: 0, cfSolved: 0, lcRating: 0, lcSolved: 0, ccRating: 0, ccSolved: 0, finalScore: 0 },
  { name: "Shreya Kumari", cfRating: 0, cfSolved: 0, lcRating: 0, lcSolved: 0, ccRating: 0, ccSolved: 0, finalScore: 0 },
  { email: "ripuhanjawla2025@gmail.com", name: "Ripuhan", cfRating: 0, cfSolved: 0, lcRating: 0, lcSolved: 0, ccRating: 0, ccSolved: 0, finalScore: 0 },
  { name: "Radhika Sahay", cfRating: 0, cfSolved: 0, lcRating: 0, lcSolved: 0, ccRating: 0, ccSolved: 0, finalScore: 0 },
  { name: "Adarsh Kumar Singh", cfRating: 0, cfSolved: 0, lcRating: 0, lcSolved: 0, ccRating: 0, ccSolved: 0, finalScore: 0 },
  { name: "Ritika Saklan", cfRating: 0, cfSolved: 0, lcRating: 0, lcSolved: 0, ccRating: 0, ccSolved: 0, finalScore: 0 },
  { name: "Siddharth Singh", cfRating: 0, cfSolved: 0, lcRating: 0, lcSolved: 0, ccRating: 0, ccSolved: 0, finalScore: 0 },
  { name: "Adarsh kumar", cfRating: 0, cfSolved: 0, lcRating: 0, lcSolved: 0, ccRating: 0, ccSolved: 0, finalScore: 0 },
  { name: "Shwetank", cfRating: 0, cfSolved: 0, lcRating: 0, lcSolved: 0, ccRating: 0, ccSolved: 0, finalScore: 0 },
];

async function seedSheetStats() {
  await connectDB();

  let updatedCodeChef = 0;
  let unmatched = 0;

  for (const row of CP_RANKING_ROWS) {
    const profRes = row.email
      ? await query<{ id: string; codechef_handle: string }>(
          `SELECT p.id, p.codechef_handle
           FROM participant_profiles p
           JOIN users u ON u.id = p.user_id
           WHERE LOWER(u.email) = LOWER($1)
           LIMIT 1`,
          [row.email]
        )
      : await query<{ id: string; codechef_handle: string }>(
          `SELECT id, codechef_handle
           FROM participant_profiles
           WHERE LOWER(display_name) = LOWER($1)
           LIMIT 1`,
          [row.name]
        );

    const profile = profRes.rows[0];
    if (!profile) {
      unmatched++;
      console.warn(`Unmatched CP Ranking row: ${row.name}`);
      continue;
    }

    if (row.ccRating > 0 || row.ccSolved > 0) {
      await query(
        `INSERT INTO platform_stats (
           participant_id, platform, handle, current_rating, highest_rating, rank, total_solved,
           contest_count, is_mock_data, last_synced_at, sync_status, error_message, updated_at
         ) VALUES ($1, 'CODECHEF', $2, $3, $3, $4, $5, NULL, FALSE, NOW(), 'SYNCED', '', NOW())
         ON CONFLICT (participant_id, platform) DO UPDATE SET
           handle = EXCLUDED.handle,
           current_rating = EXCLUDED.current_rating,
           highest_rating = EXCLUDED.highest_rating,
           rank = EXCLUDED.rank,
           total_solved = EXCLUDED.total_solved,
           is_mock_data = FALSE,
           last_synced_at = NOW(),
           sync_status = 'SYNCED',
           error_message = '',
           updated_at = NOW()`,
        [
          profile.id,
          profile.codechef_handle || "",
          row.ccRating > 0 ? row.ccRating : null,
          row.ccRating >= 1400 ? "2★" : row.ccRating > 0 ? "1★" : "",
          row.ccSolved,
        ]
      );
      updatedCodeChef++;
    }
  }

  const totals = await query<{ platform: string; sync_status: string; count: string }>(
    `SELECT platform, sync_status, COUNT(*)::text AS count
     FROM platform_stats
     GROUP BY platform, sync_status
     ORDER BY platform, sync_status`
  );
  console.log(`Updated CodeChef sheet stats for ${updatedCodeChef} participants (unmatched: ${unmatched}).`);
  console.table(totals.rows);

  await disconnectDB();
}

seedSheetStats().catch((err) => {
  console.error("Failed to seed sheet stats:", err);
  process.exit(1);
});
