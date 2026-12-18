import type { PoolClient } from 'pg';

export interface SafetyCheckItem {
  brandName: string;
  genericName: string;
  drugClass: string;
}

export interface SafetyWarning {
  type: 'allergy' | 'duplicate_therapy' | 'recent_active_therapy';
  severity: 'high' | 'medium';
  medicineName: string;
  detail: string;
}

export async function evaluatePrescriptionSafety(
  client: PoolClient,
  params: {
    clinicId: string;
    patientId: string;
    patientAllergies: string[];
    items: SafetyCheckItem[];
    excludePrescriptionId?: string;
  }
): Promise<SafetyWarning[]> {
  const warnings: SafetyWarning[] = [];
  const normalizedAllergies = params.patientAllergies
    .map((a) => a.trim().toLowerCase())
    .filter(Boolean);

  // 1. Allergy check against brandName, genericName, and drugClass
  for (const item of params.items) {
    const haystack = [item.brandName, item.genericName, item.drugClass]
      .join(' ')
      .toLowerCase();

    for (const allergy of normalizedAllergies) {
      if (haystack.includes(allergy)) {
        warnings.push({
          type: 'allergy',
          severity: 'high',
          medicineName: `${item.brandName} (${item.genericName})`,
          detail: `Matches patient recorded allergy "${allergy}".`,
        });
        break;
      }
    }
  }

  // 2. Intra-prescription duplicate generic or drug class
  const seenGenerics = new Map<string, string>();
  const seenClasses = new Map<string, string>();

  for (const item of params.items) {
    const genKey = item.genericName.trim().toLowerCase();
    const classKey = item.drugClass.trim().toLowerCase();

    if (genKey) {
      const prev = seenGenerics.get(genKey);
      if (prev) {
        warnings.push({
          type: 'duplicate_therapy',
          severity: 'high',
          medicineName: `${item.brandName} (${item.genericName})`,
          detail: `Duplicate generic ingredient "${item.genericName}" already listed with "${prev}".`,
        });
      } else {
        seenGenerics.set(genKey, item.brandName);
      }
    }

    if (classKey) {
      const prevClass = seenClasses.get(classKey);
      if (prevClass && prevClass !== item.brandName) {
        warnings.push({
          type: 'duplicate_therapy',
          severity: 'medium',
          medicineName: `${item.brandName} (${item.genericName})`,
          detail: `Same drug class "${item.drugClass}" as "${prevClass}" in this prescription.`,
        });
      } else {
        seenClasses.set(classKey, item.brandName);
      }
    }
  }

  // 3. Duplicate against recently issued prescriptions (last 14 days)
  const recentRows = await client.query<{
    reference_code: string;
    brand_name: string;
    generic_name: string;
    drug_class: string;
  }>(
    `SELECT p.reference_code, pi.brand_name, pi.generic_name, pi.drug_class
     FROM prescriptions p
     JOIN prescription_items pi ON pi.prescription_id = p.id
     WHERE p.clinic_id = $1
       AND p.patient_id = $2
       AND p.status = 'issued'
       AND p.issued_at >= NOW() - INTERVAL '14 days'
       AND ($3::uuid IS NULL OR p.id <> $3::uuid)`,
    [params.clinicId, params.patientId, params.excludePrescriptionId ?? null]
  );

  for (const item of params.items) {
    const genKey = item.genericName.trim().toLowerCase();
    const classKey = item.drugClass.trim().toLowerCase();

    const match = recentRows.rows.find(
      (r) =>
        (genKey && r.generic_name.trim().toLowerCase() === genKey) ||
        (classKey && r.drug_class.trim().toLowerCase() === classKey)
    );

    if (match) {
      warnings.push({
        type: 'recent_active_therapy',
        severity: 'medium',
        medicineName: `${item.brandName} (${item.genericName})`,
        detail: `Overlaps with recent Rx ${match.reference_code} (${match.brand_name} / ${match.generic_name}) issued within 14 days.`,
      });
    }
  }

  return warnings;
}
