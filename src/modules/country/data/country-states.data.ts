/**
 * Countries offered on the registration / edit-profile pickers and the states (regions) each
 * one shows. This file is the source of truth for that reference data: the web portal and the
 * mobile app read it from `GET /v1/countries` and `GET /v1/countries/:id/states`.
 *
 * To add a country: add an entry here (ISO 3166-1 alpha-2 code, name, and its states with
 * their official short codes), then add a migration that calls `syncCountryStates()` — copy
 * `1784335400000-sync-country-states.ts` with a newer timestamp. The sync only ADDS missing
 * countries and states; it never renames or deletes, because profiles store the state name.
 *
 * India's list matches the rows already in production (Dec 2026), so syncing adds nothing there.
 */
export interface CountryStatesEntry {
  /** ISO 3166-1 alpha-2, upper case (matches `country.iso_code`). */
  isoCode: string;
  name: string;
  /** [code, name] — code ≤ 10 chars (`states.code`). */
  states: ReadonlyArray<readonly [string, string]>;
}

export const COUNTRY_STATES: ReadonlyArray<CountryStatesEntry> = [
  {
    isoCode: 'IN',
    name: 'India',
    states: [
      ['AN', 'Andaman and Nicobar Islands'],
      ['AP', 'Andhra Pradesh'],
      ['AR', 'Arunachal Pradesh'],
      ['AS', 'Assam'],
      ['BR', 'Bihar'],
      ['CH', 'Chandigarh'],
      ['CT', 'Chhattisgarh'],
      ['DN', 'Dadra and Nagar Haveli'],
      ['DD', 'Daman and Diu'],
      ['DL', 'Delhi'],
      ['GA', 'Goa'],
      ['GJ', 'Gujarat'],
      ['HR', 'Haryana'],
      ['HP', 'Himachal Pradesh'],
      ['JK', 'Jammu and Kashmir'],
      ['JH', 'Jharkhand'],
      ['KA', 'Karnataka'],
      ['KL', 'Kerala'],
      ['LD', 'Lakshadweep'],
      ['MP', 'Madhya Pradesh'],
      ['MH', 'Maharashtra'],
      ['MN', 'Manipur'],
      ['ML', 'Meghalaya'],
      ['MZ', 'Mizoram'],
      ['NL', 'Nagaland'],
      ['OR', 'Odisha'],
      ['PY', 'Puducherry'],
      ['PB', 'Punjab'],
      ['RJ', 'Rajasthan'],
      ['SK', 'Sikkim'],
      ['TN', 'Tamil Nadu'],
      ['TG', 'Telangana'],
      ['TR', 'Tripura'],
      ['UP', 'Uttar Pradesh'],
      ['UT', 'Uttarakhand'],
      ['WB', 'West Bengal'],
    ],
  },
  {
    isoCode: 'US',
    name: 'United States',
    // 50 states + the District of Columbia (USPS codes).
    states: [
      ['AL', 'Alabama'], ['AK', 'Alaska'], ['AZ', 'Arizona'], ['AR', 'Arkansas'],
      ['CA', 'California'], ['CO', 'Colorado'], ['CT', 'Connecticut'], ['DE', 'Delaware'],
      ['DC', 'District of Columbia'], ['FL', 'Florida'], ['GA', 'Georgia'], ['HI', 'Hawaii'],
      ['ID', 'Idaho'], ['IL', 'Illinois'], ['IN', 'Indiana'], ['IA', 'Iowa'],
      ['KS', 'Kansas'], ['KY', 'Kentucky'], ['LA', 'Louisiana'], ['ME', 'Maine'],
      ['MD', 'Maryland'], ['MA', 'Massachusetts'], ['MI', 'Michigan'], ['MN', 'Minnesota'],
      ['MS', 'Mississippi'], ['MO', 'Missouri'], ['MT', 'Montana'], ['NE', 'Nebraska'],
      ['NV', 'Nevada'], ['NH', 'New Hampshire'], ['NJ', 'New Jersey'], ['NM', 'New Mexico'],
      ['NY', 'New York'], ['NC', 'North Carolina'], ['ND', 'North Dakota'], ['OH', 'Ohio'],
      ['OK', 'Oklahoma'], ['OR', 'Oregon'], ['PA', 'Pennsylvania'], ['RI', 'Rhode Island'],
      ['SC', 'South Carolina'], ['SD', 'South Dakota'], ['TN', 'Tennessee'], ['TX', 'Texas'],
      ['UT', 'Utah'], ['VT', 'Vermont'], ['VA', 'Virginia'], ['WA', 'Washington'],
      ['WV', 'West Virginia'], ['WI', 'Wisconsin'], ['WY', 'Wyoming'],
    ],
  },
];
