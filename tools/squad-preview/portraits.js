// Original miniature portraits for the local fixtures. The frame stays in place as heads change.
function portrait(id) {
  const palettes = [
    ['#e6d5bd', '#948278', '#fff2de', '#5995ad', '#4f7291'],
    ['#413942', '#251c26', '#79606b', '#f6b24c', '#9a4231'],
    ['#eec265', '#9b622e', '#ffeca1', '#54aaa3', '#33566a'],
    ['#ab4439', '#592639', '#ec8460', '#f1a53f', '#732e32'],
    ['#59546e', '#292336', '#a29ac6', '#978cef', '#564587'],
    ['#67808b', '#283440', '#9cbdc8', '#f3ba53', '#236058'],
  ];
  const [hair, shade, light, iris, coat] = palettes[id % palettes.length];
  const cut = id % 6;
  const path = (d, fill = hair, stroke = '#18101a', w = 1.8) =>
    '<path d="' + d + '" fill="' + fill + '" stroke="' + stroke + '" stroke-width="' + w + '"/>';
  const flat = (d, fill) => path(d, fill, 'none');
  const line = (d, color, w = 1) => path(d, 'none', color, w);
  const gold = 'url(#brass)';
  const frame = 'M6 29L27 13 60 15 74 39 68 66 41 78 14 71Z';
  const border =
    path(frame, 'url(#plaque)', '#100b07', 6) +
    line(frame, gold, 2.7) +
    line('M10 32L29 17 57 19 70 39 64 63 40 73 17 68Z', '#7d5220', 1) +
    path('M7 34L11 42 9 51 4 42Z', gold, '#160c06', 1) +
    flat('M13 57L18 69 33 75 15 72Z', gold);
  const shoulders =
    path('M18 65L20 54 32 48 52 47 64 53 67 64 42 74 25 70Z', '#24222c') +
    path('M34 50L48 52 42 72 37 66Z', '#d4cabf') +
    path('M36 57L44 56 42 61 44 70 39 73 38 62Z', coat, '#181015', 1) +
    path('M19 51L31 52 38 73 25 63 28 59ZM61 50L49 52 44 72 58 62 55 58Z', coat) +
    line('M23 54L31 59 28 62 36 69M57 53L52 58 55 61 47 68', '#f4c57c', 1.3) +
    flat('M20 56L23 60 22 66 19 65M60 58L65 56 65 62 62 63Z', gold);
  const helmet =
    path('M16 39L20 20 36 9 53 11 64 26 61 47 41 59 28 54Z', '#313038') +
    path('M18 24L33 11 39 12 30 23 29 37 18 32ZM44 13L52 14 62 30 52 28Z', '#5c6070') +
    path('M17 27L29 32 60 25 66 28 60 43 33 49 17 42Z', '#100e14') +
    path('M15 28L22 10 28 18 41 5 39 18 66 9 60 22 32 35Z', gold) +
    path('M17 39L27 44 34 42 61 38 54 54 36 60 23 52Z', '#4e4c54') +
    line('M21 34L26 37M39 36L54 32', '#6df5ff', 3.5) +
    line('M28 47L31 54M35 46L36 56M43 45L42 55M49 43L47 52', '#141219', 2.4) +
    path('M64 34L70 38 62 54 48 58 59 46Z', gold);
  let head = helmet;
  if (cut !== 5) {
    const eye = (x, y, flip) =>
      '<g transform="translate(' +
      x +
      ' ' +
      y +
      ') scale(' +
      flip +
      ' 1)">' +
      path('M-6 -4L5 -3Q7 7 -1 6Q-6 6 -6 -4', '#fff7df', '#35202b', 1) +
      '<ellipse cx="-1" cy="0" rx="3.9" ry="5.5" fill="' +
      iris +
      '" stroke="#1c101b" stroke-width="1.4"/>' +
      flat('M-4 -4H2L1 1H-3Z', '#241320') +
      flat('M-4 -3h2.4v2.5H-4Z', '#fff') +
      path('M-7 -6L6 -4 6 -2 -5 -3 -9 -6Z', '#261522', '#241320', 1) +
      '</g>';
    const back = [
      'M27 14Q46 -1 61 11L73 3 71 16 77 12Q84 28 64 45L70 57 56 52 50 23Z',
      'M20 24Q39 1 60 19L69 38 64 34 66 54 56 45 53 54 28 51 19 41 13 45Z',
      'M21 23Q33 5 57 18Q69 26 64 43L73 53 64 51 67 63 50 57 20 63 12 57 19 54 11 52 17 33Z',
      'M24 13L16 7 41 10 51 4 54 13 70 15 65 23 73 36 64 35 67 53 54 48 22 49 11 39 16 37 9 32 17 29Z',
      'M14 33Q2 20 13 8Q23 1 30 14Q52 4 64 23L69 61 53 53 54 58 26 53 14 61Z',
    ];
    const fringe = [
      'M15 39L11 26 18 12 28 12Q45 -1 58 12L68 10 64 19Q73 27 61 48L57 41 56 31 53 39 43 23 44 31 37 26 30 37 31 25 19 36 19 32Z',
      'M13 36L17 24 9 25 21 15 17 9 33 11 47 3 50 10 69 16 61 19 71 28 64 27 60 48 52 36 50 42 45 26 29 42 34 26 17 38 21 32Z',
      'M16 41Q6 13 27 10Q41 3 55 11L59 8Q75 19 64 39L60 54 55 34 47 23 48 32 38 25 39 31 28 32 29 27 21 33 20 46Z',
      'M13 34L9 23 16 24 15 12 24 15Q43 2 56 15L66 9 65 23 72 24 59 46 56 28 44 42 47 27 34 34 41 20 18 32 23 24Z',
      'M15 41Q7 19 22 13Q45 -1 62 19L63 44 59 41 61 57 53 48 50 23 46 32 35 31 34 23 30 32 23 33 22 24 17 45Z',
    ];
    const extras = [
      line('M50 19L60 28M58 17L51 28', '#684043', 2) + line('M50 19L60 28M58 17L51 28', '#f9bc50', 1),
      path('M16 34L29 35 27 43Q19 46 16 40ZM35 35L50 33 49 40Q47 45 37 43Z', '#826c5e33', '#16121b', 1.6) +
        line('M29 36L35 36M50 34L58 31', '#130f12', 2),
      path('M47 12Q52 -5 61 4Q69 -2 75 12L70 25 60 18 54 24Z', '#f8d883') +
        path('M54 17L60 11 67 17 60 24Z', coat, '#191421', 1.1) +
        flat('M60 14L63 17 60 20 57 17Z', '#fff3a6'),
      line('M21 39L24 47M19 43L24 42', '#9c5142', 1.5) +
        path('M54 41L60 39 59 46 57 53 55 46Z', gold, '#281821', 1),
      path('M52 22L61 18 69 22 64 29 56 29Z', gold) +
        path('M59 17L63 22 60 30 56 23Z', iris, '#211420', 1) +
        line('M61 28V43L63 46 61 49 59 46 61 43', '#ffcd6a', 1.3),
    ];
    head =
      path(back[cut], shade) +
      path('M17 24L56 21 58 36 60 34Q66 39 55 43L52 49 36 56 24 52 17 43Z', '#ffe9ce') +
      flat('M24 50L37 53 49 46 52 27 58 32 55 45 51 49 36 55Z', '#d79e91') +
      flat('M17 30L28 17 50 19 51 36 42 31 32 37 32 31 17 37Z', '#c1897c') +
      eye(23, 38, 0.85) +
      eye(43, 37, 1) +
      line('M30 48L35 48', '#7c4739', 1.2) +
      path(fringe[cut]) +
      flat('M18 24Q27 12 47 13L39 17 42 19 32 17 34 20 24 19Z', light) +
      flat('M49 13L60 17 59 21 54 18 56 23Z', light) +
      flat('M59 26L63 22 60 35 56 30Z', shade) +
      extras[cut];
  }
  return (
    '<svg class="portrait" aria-hidden="true" viewBox="0 0 80 84" stroke-linejoin="round">' +
    border +
    shoulders +
    '<g transform="rotate(' +
    [2, -5, 5, -4, 1, -3][cut] +
    ' 40 40)">' +
    head +
    '</g></svg>'
  );
}
