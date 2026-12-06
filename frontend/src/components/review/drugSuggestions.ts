/** Frequency presets and common drug list for Assisted Manual Entry autocomplete (05_OCR.md §10.6). */

export interface FrequencyPreset {
  code: string;
  label: string;
  text: string;
}

export const FREQUENCY_PRESETS: FrequencyPreset[] = [
  { code: '1-0-0', label: '1-0-0 (Morning)', text: 'Morning' },
  { code: '1-0-1', label: '1-0-1 (Morning & night)', text: 'Morning and night' },
  { code: '1-1-1', label: '1-1-1 (3 times a day)', text: 'Morning, afternoon and night' },
  { code: 'HS', label: 'At night (HS)', text: 'At bedtime' },
  { code: 'SOS', label: 'As needed (SOS)', text: 'If needed' },
];

export const COMMON_DRUG_NAMES: string[] = [
  'Acebrophylline', 'Aceclofenac', 'Acenocoumarol', 'Acyclovir', 'Albendazole',
  'Allopurinol', 'Alprazolam', 'Ambroxol', 'Amitriptyline', 'Amlodipine',
  'Amoxicillin', 'Amoxicillin-Clavulanate', 'Apixaban', 'Aspirin', 'Atenolol',
  'Atorvastatin', 'Azithromycin', 'Betahistine', 'Bisoprolol', 'Bromhexine',
  'Budesonide', 'Budesonide-Formoterol', 'Calcium Carbonate', 'Carbamazepine',
  'Carbimazole', 'Carvedilol', 'Cefixime', 'Cefpodoxime', 'Ceftriaxone',
  'Cefuroxime', 'Cetirizine', 'Chlorthalidone', 'Cilnidipine', 'Ciprofloxacin',
  'Clarithromycin', 'Clindamycin', 'Clonazepam', 'Clonidine', 'Clopidogrel',
  'Clotrimazole', 'Colchicine', 'Cotrimoxazole', 'Dabigatran', 'Dapagliflozin',
  'Deflazacort', 'Dexamethasone', 'Dicyclomine', 'Diclofenac', 'Digoxin',
  'Domperidone', 'Doxycycline', 'Drotaverine', 'Duloxetine', 'Empagliflozin',
  'Enalapril', 'Epinephrine', 'Escitalopram', 'Esomeprazole', 'Etoricoxib',
  'Ezetimibe', 'Famotidine', 'Febuxostat', 'Fenofibrate', 'Ferrous Ascorbate',
  'Fexofenadine', 'Finasteride', 'Fluconazole', 'Flunarizine', 'Fluoxetine',
  'Fluticasone', 'Folic Acid', 'Furosemide', 'Gabapentin', 'Gliclazide',
  'Glimepiride', 'Hydrochlorothiazide', 'Hydrocortisone', 'Hydroxychloroquine',
  'Hydroxyurea', 'Ibuprofen', 'Insulin Aspart', 'Insulin Glargine', 'Insulin Human',
  'Ipratropium', 'Isosorbide Mononitrate', 'Itraconazole', 'Ivabradine',
  'Ivermectin', 'Ketoconazole', 'Ketorolac', 'Lactulose', 'Lamotrigine',
  'Lansoprazole', 'Latanoprost', 'Leflunomide', 'Levetiracetam', 'Levocetirizine',
  'Levofloxacin', 'Levosalbutamol', 'Levothyroxine', 'Linezolid', 'Lisinopril',
  'Loperamide', 'Loratadine', 'Lorazepam', 'Losartan', 'Mefenamic Acid',
  'Metformin', 'Methotrexate', 'Methylprednisolone', 'Metoclopramide', 'Metoprolol',
  'Metronidazole', 'Montelukast', 'Moxifloxacin', 'Mupirocin', 'Naproxen',
  'Nebivolol', 'Nifedipine', 'Nitrofurantoin', 'Nitroglycerin', 'Ofloxacin',
  'Olmesartan', 'Omeprazole', 'Ondansetron', 'Oral Rehydration Salts', 'Ornidazole',
  'Oseltamivir', 'Oxcarbazepine', 'Pantoprazole', 'Paracetamol', 'Paroxetine',
  'Phenytoin', 'Pioglitazone', 'Potassium Chloride', 'Prasugrel', 'Prazosin',
  'Prednisolone', 'Pregabalin', 'Propranolol', 'Rabeprazole', 'Racecadotril',
  'Ramipril', 'Ranitidine', 'Rifaximin', 'Rivaroxaban', 'Rosuvastatin',
  'Sacubitril-Valsartan', 'Salbutamol', 'Sertraline', 'Sildenafil', 'Silodosin',
  'Simvastatin', 'Sitagliptin', 'Sodium Valproate', 'Spironolactone', 'Sucralfate',
  'Sulfasalazine', 'Sumatriptan', 'Tadalafil', 'Tamsulosin', 'Telmisartan',
  'Teneligliptin', 'Theophylline', 'Ticagrelor', 'Timolol', 'Tiotropium',
  'Topiramate', 'Torsemide', 'Tramadol', 'Trimetazidine', 'Ursodeoxycholic Acid',
  'Valproic Acid', 'Venlafaxine', 'Vildagliptin', 'Vitamin B12', 'Vitamin C',
  'Vitamin D3', 'Voglibose', 'Warfarin', 'Xylometazoline', 'Zinc Sulphate', 'Zolpidem',
];

export function filterDrugSuggestions(query: string, limit = 8): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return COMMON_DRUG_NAMES.slice(0, limit);
  const starts = COMMON_DRUG_NAMES.filter((d) => d.toLowerCase().startsWith(q));
  const contains = COMMON_DRUG_NAMES.filter(
    (d) => !d.toLowerCase().startsWith(q) && d.toLowerCase().includes(q),
  );
  return [...starts, ...contains].slice(0, limit);
}
