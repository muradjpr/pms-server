import bcrypt from 'bcryptjs';
import { withTransaction, pool } from './pool.js';

async function seed() {
  await withTransaction(async (client) => {
    // 1. Clinic
    const existingClinic = await client.query<{ id: string }>(
      `SELECT id FROM clinics WHERE name = $1 LIMIT 1`,
      ['Sheresta Care Clinic & Diagnostic']
    );

    let clinicId: string;
    if (existingClinic.rows[0]) {
      clinicId = existingClinic.rows[0].id;
    } else {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO clinics (name, address, phone, email)
         VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [
          'Sheresta Care Clinic & Diagnostic',
          'House 14, Road 6, Dhanmondi, Dhaka 1205',
          '+880-1711-000111',
          'contact@sheresta.clinic',
        ]
      );
      clinicId = inserted.rows[0]!.id;
    }

    // 2. Demo Doctor
    const demoEmail = 'doctor@sheresta.clinic';
    const existingDoctor = await client.query<{ id: string }>(
      `SELECT id FROM doctors WHERE email = $1 LIMIT 1`,
      [demoEmail]
    );

    let doctorId: string;
    if (existingDoctor.rows[0]) {
      doctorId = existingDoctor.rows[0].id;
    } else {
      const passwordHash = await bcrypt.hash('DemoPass123!', 10);
      const insertedDoc = await client.query<{ id: string }>(
        `INSERT INTO doctors (
          clinic_id, email, password_hash, full_name, role, specialty,
          qualifications, license_number, phone, signature_text
        ) VALUES ($1, $2, $3, $4, 'doctor', $5, $6, $7, $8, $9)
        RETURNING id`,
        [
          clinicId,
          demoEmail,
          passwordHash,
          'Dr. Arifur Rahman',
          'Internal Medicine & Family Physician',
          'MBBS (DMC), FCPS (Medicine)',
          'BMDC Reg. No. A-48291',
          '+880-1711-223344',
          'Dr. Arifur Rahman, MBBS, FCPS',
        ]
      );
      doctorId = insertedDoc.rows[0]!.id;
    }

    // 3. Global Seeded Medicines
    const existingMeds = await client.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM medicines WHERE clinic_id IS NULL`
    );

    if (Number(existingMeds.rows[0]?.count ?? 0) === 0) {
      const medicines = [
        ['Napa', 'Paracetamol', 'Analgesic / Antipyretic', '500 mg', 'tablet', 'Beximco', '1+1+1', '5 days', 'After meal'],
        ['Napa Extra', 'Paracetamol + Caffeine', 'Analgesic / Antipyretic', '500mg+65mg', 'tablet', 'Beximco', '1+0+1', '5 days', 'After meal'],
        ['Ace', 'Paracetamol', 'Analgesic / Antipyretic', '120 mg/5ml', 'syrup', 'Square', '1 tsp 8 hourly', '5 days', 'After meal'],
        ['Seclo', 'Omeprazole', 'Proton Pump Inhibitor', '20 mg', 'capsule', 'Square', '1+0+1', '14 days', 'Before meal'],
        ['Sergel', 'Esomeprazole', 'Proton Pump Inhibitor', '20 mg', 'capsule', 'Healthcare', '1+0+1', '14 days', 'Before meal'],
        ['Maxpro', 'Esomeprazole', 'Proton Pump Inhibitor', '40 mg', 'tablet', 'Renata', '1+0+0', '14 days', 'Before meal'],
        ['Azith', 'Azithromycin', 'Macrolide Antibiotic', '500 mg', 'tablet', 'Square', '1+0+0', '5 days', 'After meal'],
        ['Moxacil', 'Amoxicillin', 'Penicillin Antibiotic', '500 mg', 'capsule', 'Square', '1+1+1', '7 days', 'After meal'],
        ['Fimoxyl', 'Amoxicillin + Clavulanic Acid', 'Penicillin Antibiotic', '625 mg', 'tablet', 'Sanofi', '1+0+1', '7 days', 'After meal'],
        ['Cef-3', 'Cefixime', 'Cephalosporin Antibiotic', '200 mg', 'capsule', 'Square', '1+0+1', '7 days', 'After meal'],
        ['Ciprocin', 'Ciprofloxacin', 'Fluoroquinolone Antibiotic', '500 mg', 'tablet', 'Square', '1+0+1', '7 days', 'After meal'],
        ['Fexo', 'Fexofenadine', 'Antihistamine', '120 mg', 'tablet', 'Square', '0+0+1', '7 days', 'After meal'],
        ['Alatrol', 'Cetirizine', 'Antihistamine', '10 mg', 'tablet', 'Square', '0+0+1', '7 days', 'After meal'],
        ['Monas', 'Montelukast', 'Leukotriene Receptor Antagonist', '10 mg', 'tablet', 'ACME', '0+0+1', '30 days', 'After meal'],
        ['Tofen', 'Ketotifen', 'Antihistamine / Mast Cell Stabilizer', '1 mg', 'tablet', 'Beximco', '0+0+1', '14 days', 'After meal'],
        ['Amdocal', 'Amlodipine', 'Calcium Channel Blocker', '5 mg', 'tablet', 'Beximco', '1+0+0', '30 days', 'After meal'],
        ['Osartan', 'Losartan Potassium', 'ARB Antihypertensive', '50 mg', 'tablet', 'Incepta', '1+0+0', '30 days', 'After meal'],
        ['Bizoran', 'Amlodipine + Olmesartan', 'CCB + ARB Antihypertensive', '5mg+20mg', 'tablet', 'Beximco', '1+0+0', '30 days', 'After meal'],
        ['Comet', 'Metformin', 'Biguanide Antidiabetic', '500 mg', 'tablet', 'Square', '1+0+1', '30 days', 'With meal'],
        ['Atova', 'Atorvastatin', 'Statin', '10 mg', 'tablet', 'Incepta', '0+0+1', '30 days', 'After meal'],
        ['Clopid', 'Clopidogrel', 'Antiplatelet', '75 mg', 'tablet', 'Drug International', '0+1+0', '30 days', 'After meal'],
        ['Naprox', 'Naproxen', 'NSAID', '500 mg', 'tablet', 'Square', '1+0+1', '5 days', 'After meal'],
        ['Ketorolac', 'Ketorolac Tromethamine', 'NSAID', '10 mg', 'tablet', 'Incepta', '1+0+1', '3 days', 'After meal'],
        ['Salbutamol', 'Salbutamol', 'Beta-2 Agonist', '100 mcg/puff', 'inhaler', 'Beximco', '2 puffs SOS', '30 days', 'Anytime'],
        ['Tuska', 'Dextromethorphan + Pseudoephedrine', 'Antitussive', '100 ml', 'syrup', 'Square', '2 tsp 8 hourly', '5 days', 'After meal'],
      ] as const;

      for (const m of medicines) {
        await client.query(
          `INSERT INTO medicines (
            clinic_id, brand_name, generic_name, drug_class, strength,
            dosage_form, manufacturer, default_dosage, default_duration, default_meal_timing
          ) VALUES (NULL, $1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [...m]
        );
      }
    }

    // 4. Sample Patients
    const existingPatients = await client.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM patients WHERE clinic_id = $1`,
      [clinicId]
    );

    if (Number(existingPatients.rows[0]?.count ?? 0) === 0) {
      await client.query(
        `INSERT INTO patients (
          clinic_id, created_by_doctor_id, full_name, age_years, gender,
          phone, blood_group, allergies, chronic_conditions, notes
        ) VALUES
        ($1, $2, 'Farhana Yasmin', 34, 'female', '+880-1712-345678', 'B+', '["Penicillin", "Amoxicillin"]'::jsonb, '["Allergic Rhinitis"]'::jsonb, 'Avoid beta-lactam penicillins'),
        ($1, $2, 'Mahmudul Hasan', 56, 'male', '+880-1819-987654', 'O+', '["NSAID"]'::jsonb, '["Hypertension", "Type 2 Diabetes"]'::jsonb, 'Monitor BP & fasting glucose'),
        ($1, $2, 'Nusrat Jahan', 26, 'female', '+880-1911-445566', 'A+', '[]'::jsonb, '[]'::jsonb, '')`,
        [clinicId, doctorId]
      );
    }

    // 5. Reusable Prescription Templates
    const existingTemplates = await client.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM prescription_templates WHERE doctor_id = $1`,
      [doctorId]
    );

    if (Number(existingTemplates.rows[0]?.count ?? 0) === 0) {
      const templates = [
        {
          name: 'Acute Viral Fever',
          category: 'Fever',
          chief_complaints: 'High-grade fever, body ache, malaise for 2 days',
          provisional_diagnosis: 'Acute Viral Pyrexia',
          clinical_notes: 'Advise adequate oral hydration and tepid sponging.',
          advice: 'Drink plenty of fluids. Return if fever persists beyond 4 days or rash appears.',
          items: [
            {
              brand_name: 'Napa',
              generic_name: 'Paracetamol',
              drug_class: 'Analgesic / Antipyretic',
              strength: '500 mg',
              dosage_form: 'tablet',
              dosage_frequency: '1+1+1',
              duration: '5 days',
              meal_timing: 'After meal',
              instructions: 'Take if temp > 100°F',
            },
            {
              brand_name: 'Seclo',
              generic_name: 'Omeprazole',
              drug_class: 'Proton Pump Inhibitor',
              strength: '20 mg',
              dosage_form: 'capsule',
              dosage_frequency: '1+0+1',
              duration: '7 days',
              meal_timing: 'Before meal',
              instructions: '30 mins before breakfast & dinner',
            },
          ],
        },
        {
          name: 'Upper Respiratory Tract Infection (URTI)',
          category: 'Respiratory',
          chief_complaints: 'Runny nose, sore throat, dry cough for 3 days',
          provisional_diagnosis: 'Acute URTI',
          clinical_notes: 'Throat mildly congested, chest clear bilaterally.',
          advice: 'Warm saline gargle 3 times daily. Avoid cold beverages.',
          items: [
            {
              brand_name: 'Fexo',
              generic_name: 'Fexofenadine',
              drug_class: 'Antihistamine',
              strength: '120 mg',
              dosage_form: 'tablet',
              dosage_frequency: '0+0+1',
              duration: '7 days',
              meal_timing: 'After meal',
              instructions: 'At bedtime',
            },
            {
              brand_name: 'Napa',
              generic_name: 'Paracetamol',
              drug_class: 'Analgesic / Antipyretic',
              strength: '500 mg',
              dosage_form: 'tablet',
              dosage_frequency: '1+0+1',
              duration: '3 days',
              meal_timing: 'After meal',
              instructions: 'For throat pain or fever',
            },
            {
              brand_name: 'Tuska',
              generic_name: 'Dextromethorphan + Pseudoephedrine',
              drug_class: 'Antitussive',
              strength: '100 ml',
              dosage_form: 'syrup',
              dosage_frequency: '2 tsp 8 hourly',
              duration: '5 days',
              meal_timing: 'After meal',
              instructions: 'Shake well before use',
            },
          ],
        },
        {
          name: 'Acute Gastritis / APD',
          category: 'Gastroenterology',
          chief_complaints: 'Epigastric burning pain, bloating, sour eructation',
          provisional_diagnosis: 'Acid Peptic Disease (APD)',
          clinical_notes: 'Soft abdomen, mild epigastric tenderness.',
          advice: 'Eat small frequent meals. Avoid spicy, oily food, NSAIDs, and late dinners.',
          items: [
            {
              brand_name: 'Sergel',
              generic_name: 'Esomeprazole',
              drug_class: 'Proton Pump Inhibitor',
              strength: '20 mg',
              dosage_form: 'capsule',
              dosage_frequency: '1+0+1',
              duration: '14 days',
              meal_timing: 'Before meal',
              instructions: '30 mins before meals',
            },
          ],
        },
        {
          name: 'Essential Hypertension Starter',
          category: 'Cardiology',
          chief_complaints: 'Occasional occipital headache, elevated BP on routine check',
          provisional_diagnosis: 'Essential Hypertension (Newly Diagnosed)',
          clinical_notes: 'Counselled on DASH diet and daily 30-min brisk walk.',
          advice: 'Low salt diet (<5g/day). Check BP twice weekly and bring log on follow-up.',
          items: [
            {
              brand_name: 'Amdocal',
              generic_name: 'Amlodipine',
              drug_class: 'Calcium Channel Blocker',
              strength: '5 mg',
              dosage_form: 'tablet',
              dosage_frequency: '1+0+0',
              duration: '30 days',
              meal_timing: 'After meal',
              instructions: 'Take at the same time every morning',
            },
          ],
        },
      ];

      for (const tpl of templates) {
        await client.query(
          `INSERT INTO prescription_templates (
            clinic_id, doctor_id, name, category, chief_complaints,
            provisional_diagnosis, clinical_notes, advice, items, is_shared_with_clinic
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, TRUE)`,
          [
            clinicId,
            doctorId,
            tpl.name,
            tpl.category,
            tpl.chief_complaints,
            tpl.provisional_diagnosis,
            tpl.clinical_notes,
            tpl.advice,
            JSON.stringify(tpl.items),
          ]
        );
      }
    }

    console.log('Seed completed successfully. Demo doctor:', demoEmail, '/ DemoPass123!');
  });
}

seed()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await pool.end();
  });
