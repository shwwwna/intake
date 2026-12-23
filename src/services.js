// What each service needs from the client. Items sharing a key are asked for once,
// even when the quote has several services that need them.
const logo = {
  key: 'logo', section: 'Brand', kind: 'files', label: 'Logo files',
  help: 'The original files if you have them, such as AI, EPS, SVG or PDF. If not, the largest image you have.',
};
const servicesOffered = {
  key: 'services', section: 'What you offer', kind: 'text', label: 'Services you offer',
  help: 'List each service with a sentence or two in your own words. A document is fine too.',
};
const accounts = {
  key: 'social-links', section: 'Online accounts', kind: 'text', label: 'Social media pages',
  help: 'Links to each page you have. Please don’t send passwords.',
};

export const SERVICES = [
  {
    id: 'brand', name: 'Brand identity', detail: 'Logo, colours, type and a guide to using them',
    needs: [
      { key: 'brand-now', section: 'Brand', kind: 'text', label: 'How patients should see your practice',
        help: 'A few words or sentences, for example calm, modern, family-run.' },
      { ...logo, required: false },
      { key: 'brand-likes', section: 'Brand', kind: 'text', label: 'Brands you like, and why', required: false,
        help: 'They don’t have to be medical.' },
      { key: 'brand-uses', section: 'Brand', kind: 'text', label: 'Where the brand will appear',
        help: 'For example signs, uniforms, stationery, website.' },
    ],
  },
  {
    id: 'website', name: 'Website', detail: 'Design, build and launch',
    needs: [
      { key: 'contact', section: 'Practice details', kind: 'text', label: 'Address, phone and email',
        help: 'Exactly as patients should see them. Include parking or entrance notes if they help.' },
      { key: 'hours', section: 'Practice details', kind: 'text', label: 'Opening hours',
        help: 'Each day, plus public holidays and after-hours arrangements.' },
      { key: 'booking', section: 'Practice details', kind: 'text', label: 'Online booking link',
        help: 'The page patients use to book.' },
      { key: 'fees', section: 'Practice details', kind: 'text', label: 'Fees and billing',
        help: 'Consultation fees, bulk billing, payment methods and cancellation policy.' },
      servicesOffered,
      { key: 'about', section: 'What you offer', kind: 'text', label: 'About the practice',
        help: 'How it started, who you look after and what makes it different.' },
      { key: 'team', section: 'Your team', kind: 'text', label: 'Practitioners',
        help: 'For each person: name, title, qualifications, registration number, interests, languages and a short bio.' },
      { key: 'team-photos', section: 'Your team', kind: 'files', label: 'Team photos',
        help: 'One clear photo each, with the person’s name as the file name. Check they’re happy for it to be used.' },
      logo,
      { key: 'practice-photos', section: 'Photos', kind: 'files', label: 'Photos of the practice',
        help: 'Outside, reception and rooms. Make sure no patients or patient details are visible.' },
      { key: 'policies', section: 'Practice details', kind: 'files', label: 'Privacy policy and patient forms', required: false,
        help: 'Blank forms only.' },
      { key: 'domain', section: 'Online accounts', kind: 'text', label: 'Who manages your website address',
        help: 'The company it’s registered with, and who to contact. Please don’t send passwords.' },
    ],
  },
  {
    id: 'search', name: 'Search', detail: 'Help patients find the practice on Google',
    needs: [
      { key: 'areas', section: 'Finding patients', kind: 'text', label: 'Suburbs you serve',
        help: 'Most important first.' },
      { key: 'priorities', section: 'Finding patients', kind: 'text', label: 'Services you want more bookings for',
        help: 'Most important first.' },
      servicesOffered,
      { key: 'google', section: 'Online accounts', kind: 'text', label: 'Google Business Profile',
        help: 'The link to it, and who manages it. Please don’t send passwords.' },
    ],
  },
  {
    id: 'social', name: 'Social media', detail: 'Planning, posts and reporting',
    needs: [
      accounts,
      { key: 'social-photos', section: 'Photos', kind: 'files', label: 'Photos and videos for posts',
        help: 'Make sure no patients or patient details are visible.' },
      { key: 'social-limits', section: 'Finding patients', kind: 'text', label: 'Topics to avoid', required: false,
        help: 'Anything you’d rather not post about.' },
      { key: 'approver', section: 'Online accounts', kind: 'text', label: 'Who approves posts',
        help: 'Name, email, and how quickly they can usually reply.' },
    ],
  },
];

const ORDER = ['Practice details', 'What you offer', 'Your team', 'Brand', 'Photos', 'Finding patients', 'Online accounts'];

/** The checklist for a set of services. Something any service requires stays required. */
export function checklist(serviceIds) {
  const byKey = new Map();
  for (const service of SERVICES.filter((s) => serviceIds.includes(s.id))) {
    for (const need of service.needs) {
      const required = need.required !== false;
      const seen = byKey.get(need.key);
      if (seen) seen.required ||= required;
      else byKey.set(need.key, { ...need, required });
    }
  }
  return [...byKey.values()].sort((a, b) => ORDER.indexOf(a.section) - ORDER.indexOf(b.section));
}
