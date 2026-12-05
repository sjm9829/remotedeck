// Line icons (3-15), drawn inline so they follow the text colour. 18 px grid.

const PATHS: Record<string, string> = {
  inbox: 'M3 12h4l2 3h6l2-3h4M5 5h14l2 7v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6z',
  threads: 'M4 5h16v10H9l-5 4z',
  dashboard: 'M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z',
  spark: 'M4 19V9M9 19V5M14 19v-7M19 19v-11',
  terminal: 'M4 5h16v14H4zM7 9l3 3-3 3M12 15h5',
  settings: 'M4 7h10M18 7h2M4 17h4M12 17h8M14 5v4M8 15v4',
  gear: 'M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6zM12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1',
  book: 'M5 4h10a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h10',
  folder: 'M3 6h6l2 2h10v11H3z',
  server: 'M4 4h16v6H4zM4 14h16v6H4zM7 7h.01M7 17h.01M11 7h6M11 17h6',
  close: 'M6 6l12 12M6 18L18 6',
  search: 'M16 16l5 5M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0z',
  plus: 'M12 5v14M5 12h14',
  more: 'M6 12h.01M12 12h.01M18 12h.01',
  grip: 'M9 6h.01M9 12h.01M9 18h.01M15 6h.01M15 12h.01M15 18h.01',
  send: 'M5 12h13M13 6l6 6-6 6',
  attach: 'M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48',
  back: 'M15 6l-6 6 6 6',
  menu: 'M4 7h16M4 12h16M4 17h16',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M8 14h3',
  flask: 'M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3M7.5 14h9',
  chevron: 'M9 6l6 6-6 6',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  check: 'M5 12l5 5L20 7',
  note: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5',
  pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15 9h.01',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6',
  link: 'M10 13a5 5 0 0 0 7.07 0l2.12-2.12a5 5 0 0 0-7.07-7.07L10.5 5.43M14 11a5 5 0 0 0-7.07 0L4.81 13.1a5 5 0 1 0 7.07 7.07l1.6-1.6',
  listBullet: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',
  listOrdered: 'M10 6h10M10 12h10M10 18h10M4 5h1v4M4 11h2l-2 2h2M4 17h2v2H4',
  quote: 'M6 7h4v5H7a3 3 0 0 0 3 3M14 7h4v5h-3a3 3 0 0 0 3 3',
  callout: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 11v5M12 8h.01',
  code: 'M8 8l-4 4 4 4M16 8l4 4-4 4M14 5l-4 14',
  rule: 'M4 12h16',
  table: 'M4 5h16v14H4zM4 10h16M10 5v14',
  edit: 'M4 20v-4L14.5 5.5a2.12 2.12 0 0 1 3 3L7 19l-3 1zM13.5 6.5l3 3',
  mail: 'M3 6h18v12H3zM3 7l9 6 9-6',
  package: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',
  framelab: 'M4 5h16v14H4zM8 5v14M16 5v14M4 9h4M16 9h4M4 15h4M16 15h4M10 10l5 2-5 2z',
  mic: 'M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM6 11a6 6 0 0 0 12 0M12 17v4M9 21h6',
  history: 'M3 12a9 9 0 1 0 2.6-6.4M3 4v4h4M12 8v4l3 2',
  external: 'M14 5h5v5M19 5l-9 9M18 13v6H5V6h6',
  sidebar: 'M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM9 5v14',
  reorder: 'M7 5v14M7 5l-3 3M7 5l3 3M17 19V5M17 19l-3-3M17 19l3-3',
  modeRing: 'M12 5a7 7 0 1 0 0 14a7 7 0 1 0 0-14z',
  modeDot: 'M12 5a7 7 0 1 0 0 14a7 7 0 1 0 0-14zM12 10.2a1.8 1.8 0 1 0 0 3.6a1.8 1.8 0 1 0 0-3.6z',
  maximize: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  compare: 'M12 4v16M8 8l-4 4 4 4M16 8l4 4-4 4',
  play: 'M8 5l11 7-11 7z',
  download: 'M12 4v11M7 11l5 5 5-5M5 20h14',
  sparkles: 'M12 4l1.8 4.6L18 10l-4.2 1.4L12 16l-1.8-4.6L6 10l4.2-1.4zM19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z',
  heart: 'M12 20s-7-4.5-9.2-8.5C1.3 8.8 2.8 5 6.5 5c2.1 0 3.7 1.1 5.5 3.1C13.8 6.1 15.4 5 17.5 5 21.2 5 22.7 8.8 21.2 11.5 19 15.5 12 20 12 20z',
  refresh: 'M21 12a9 9 0 1 1-9-9c2.5 0 4.9 1 6.7 2.7L21 8M21 3v5h-5',
  minimize: 'M9 4v5H4M15 4v5h5M15 20v-5h5M9 20v-5H4',
  star: 'M12 3.5l2.6 5.3 5.9.9-4.2 4.1 1 5.9L12 17l-5.3 2.7 1-5.9-4.2-4.1 5.9-.9z',
};

export function Icon({name, label}: {name: keyof typeof PATHS | string; label?: string}) {
  return (
    <svg className="icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden={label ? undefined : true} role={label ? 'img' : undefined}
      aria-label={label} fill="none" stroke="currentColor" strokeWidth={name === 'more' ? 3 : name === 'grip' ? 2.6 : 1.8} strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[name] ?? ''} />
    </svg>
  );
}
