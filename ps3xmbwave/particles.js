'use strict';
// Particle layer renderer: ports 1:1 3D cloth-emitted glitter flakes, quaternion spin, Blinn-Phong glint,
// thin-film iridescence, and depth-of-field bokeh from Silk Waves (MIT: kacboy/silk-waves-web / maj113, Issue #2).
// Consumes `PARTICLE_SETTINGS` from `particles-settings.js` and is called by `index.html`.

(function () {
  function compile(gl, src, type) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const info = gl.getShaderInfoLog(shader) || 'shader compile failed';
      gl.deleteShader(shader);
      throw new Error(info);
    }
    return shader;
  }

  function link(gl, vsSrc, fsSrc) {
    const program = gl.createProgram();
    const vs = compile(gl, vsSrc, gl.VERTEX_SHADER);
    const fs = compile(gl, fsSrc, gl.FRAGMENT_SHADER);
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const info = gl.getProgramInfoLog(program) || 'program link failed';
      gl.deleteProgram(program);
      throw new Error(info);
    }
    return program;
  }

  function uloc(gl, program, name) { return gl.getUniformLocation(program, name); }

  function aloc(gl, program, name) {
    const loc = gl.getAttribLocation(program, name);
    if (loc < 0) throw new Error('Missing attribute: ' + name);
    return loc;
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function clamp01(v) {
    return Math.max(0, Math.min(1, v));
  }

  function num(v, fallback) {
    return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  }

  function smoothstep(e0, e1, x) {
    const t = clamp01((x - e0) / (e1 - e0));
    return t * t * (3 - 2 * t);
  }

  // ---- Silk Waves constants (Common.glsl & BufferA.glsl) ----
  const K_PI = 3.14159265;
  const K_STEP = 2.0e-4;
  const K_WRAP = 10.0;
  const K_FADE = 0.0216;
  const K_START_CLOCK = 0.8;
  const K_START_LAG = 0.7982;
  const K_REST = 0.306;
  const K_TENSION = 0.25;
  const K_DAMPING = 2.0e-4;
  const K_PUSH = 0.1;
  const K_PULL = 0.04;
  const K_EDGE_X = 0.4;
  const K_EDGE_Y = 0.2;

  const K_BOX_X = 5.677;
  const K_BOX_Y = 1.0;
  const K_BOX_Z = 1.0;
  const K_ORIGIN_Y = -0.47;
  const K_AXIS_X = -0.9942;
  const K_AXIS_Y = 0.0868;
  const K_AXIS_Z = 0.0654;
  const K_OFFSET_X = -8.2;
  const K_OFFSET_Y = -1.088;
  const K_OFFSET_Z = -8.4;

  const K_FOCAL_Y = 2.00569;
  const K_FOCAL_X = 2.00569 / (16.0 / 9.0);

  const K_EXPOSURE = [1.41, 1.10, 1.05, 1.20];
  const K_WHITE = [1.0, 1.0, 0.9, 1.0];
  const K_TURN = [10.0, 18.1, 18.1, 18.1];
  const K_FLAKE_SIZE = [0.054, 0.054, 0.047, 0.047];
  const K_FLARE = [-1.834, -1.34, -1.34, -1.834];
  const K_SCALE_Y = [1.2, 1.275, 1.275, 1.2];
  const K_SCALE_Z = [3.0, 2.89, 2.89, 3.0];

  const K_TICK = 0.0089;
  const K_DRAG = 0.03;
  const K_KICK = 0.225;
  const K_GRAVITY = -6.8e-5;
  const K_SPIN = 2.74 / 60.0;

  const K_LOW_X = -10.0;
  const K_LOW_Y = -10.0;
  const K_LOW_Z = -12.0;
  const K_HIGH_X = 10.0;
  const K_HIGH_Y = 10.0;
  const K_HIGH_Z = 7.0;

  const K_EYE_X = 0.0;
  const K_EYE_Y = 0.0;
  const K_EYE_Z = 2.0;
  const K_LAMP_X = 4.2;
  const K_LAMP_Y = 2.6;
  const K_LAMP_Z = -7.6;
  const K_FOCUS_0 = 6.1;
  const K_FOCUS_1 = 7.4;
  const K_FOCUS_2 = 12.8;
  const K_FOCUS_3 = 16.9;

  const CLOTH_N = 19;
  const CLOTH_COUNT = CLOTH_N * CLOTH_N;

  const K_WARM = new Uint32Array([
    2906191770, 2228755344, 2449172255, 2161822228, 2301935314, 3306521363, 2607879810, 1171993695,
    1923972644, 2259061680, 2435382735, 1536345199, 1856515414, 1658852928, 2284369144, 1876716180,
    2275796104, 1944040486, 2741285927, 1121557426, 2791754706, 2162400616, 2246300514, 1574552614,
    2586139404, 1654797278, 2040898205, 1957731016, 2330006078, 2391703991, 2074159572, 2773959953,
    2342873457, 1427895360, 2287974662, 2748971992, 2346750117, 2149581824, 2691505977, 1432249741,
    2394052333, 2296404984, 2049996425, 2971319362, 2339073582, 1189078083, 2242473416, 1970003248,
    2502401369, 1733409459, 2389032206, 2049510576, 2640512154, 1366094569, 2221114433, 2288741690,
    2342308830, 2044480215, 2791508868, 2178691550, 2548079387, 1322674915, 2514533039, 2901472354,
    2094881387, 2052967612, 1972945416, 3267937070, 1570466221, 2166760562, 1608454478, 1865104927,
    1424064758, 2308217864, 2380101797, 2149581824, 2649691896, 1931758791, 2234625661, 1940024401,
    2267987483, 2149196743, 2431305154, 2649349417, 2376674657, 618468668,  2351090956, 2018661532,
    2422457506, 2056811226, 2653121596, 2274827627, 2464357336, 1394297885, 2485089146, 2334590023,
    2233801506, 2963254396, 2451237555, 2691198481, 2334241360, 1062794535, 2161824255, 3038819579,
    2006493591, 1943862727, 1360609619, 1829891152, 1159741705, 1298023710, 1134299280, 2888943203,
    2279225509, 2149581824, 1785237159, 1516490065, 1869110863, 2808924806, 1965563352, 3151740007,
    2011219345, 2597203065, 1709376791, 2615610917, 1524704458, 1662151731, 1659112535, 2728087420,
    1725850624, 1003805702, 1541542797, 2384683846, 1936087869, 1767877649, 1944416993, 2891441547,
    1709099644, 2820635557, 1629784592, 3563140188, 1537167797, 1881357279, 1633599822, 1633936477,
    1625600241, 2195307012, 1252282520, 2955418643, 2044612685, 1138129797, 2098718885, 2149581824,
    1419994845, 1688243369, 1046826612, 2133080917, 1486882319, 1524712114, 1197835697, 2401238010,
    1080419670, 3714312788, 925160693,  2828391280, 933598349,  2283295089, 1214202921, 2170825384,
    1067787220, 1784734524, 1273459566, 2758048812, 958501641,  2372488620, 1445302945, 2795832121,
    879090242,  2741044007, 1206278632, 3161040334, 1315512700, 2115943460, 1911109951, 2773619744,
    2238245077, 3160521542, 2677967045, 2644478586, 1947682981, 2149581824, 1319046988, 1768543400,
    1138970359, 2133449744, 1625816729, 2371892228, 916653615,  2127977501, 1223013838, 2958891822,
    870706537,  2976126021, 958702855,  2686731098, 1054856350, 2485964124, 950299711,  1725906210,
    1260940259, 1696168832, 1088279422, 2435021631, 1218906910, 1410259841, 1289763511, 1712860496,
    1336314459, 1499182192, 1529278964, 2102315943, 2238067117, 980822854,  2082873648, 3211330865,
    2707292417, 1362031831, 1914212517, 2149581824, 1314490248, 1617378707, 1423830826, 1369768956,
    1218236095, 1504119864, 1835095652, 942185744,  1495401992, 1994879902, 1486818712, 3085149381,
    1314710847, 2040939006, 1822559443, 1758809136, 1524475015, 1708955015, 1394564130, 2149960336,
    1746756528, 1544813516, 1373553501, 1746738048, 1503398631, 1156291796, 1642160795, 2079445524,
    1554016798, 2379551659, 2229113315, 2279883911, 1407070553, 2771680274, 1574721851, 1517147154,
    2019248293, 2149581824, 2308253610, 1264196492, 1989551926, 703425145,  2149111529, 2741065046,
    2228979311, 2925874627, 2119869985, 1852294165, 2052787630, 2221814538, 1964668234, 2896757664,
    2207700196, 1721785640, 2279382146, 1922899487, 2262529056, 2359049466, 2526694321, 1075544955,
    1977228122, 1659402918, 2169780989, 1274506219, 2061005458, 2087412444, 1758886450, 841661179,
    1930717642, 2129128487, 1796573528, 2314040406, 1578316014, 2095057514, 2199820453, 2149581824,
    2635593527, 1805808709, 2492884699, 2284578052, 2463938166, 1814033755, 3008996882, 3304428265,
    2471855559, 3529077891, 2589168983, 1029126883, 2593355010, 2736839856, 2568256664, 1297960357,
    2883206208, 2489091408, 2480337860, 2523224634, 3008834419, 1154800138, 2572770052, 2543990106,
    2937594533, 1054962538, 2425539147, 2381929722, 2543047159, 2170819403, 2320374159, 2591409250,
    2706831674, 1868544704, 2576574679, 2018362763, 2351001765, 2149581824, 2438489817, 1517112120,
    2191150712, 2359645432, 1994081820, 2241469146, 2408938948, 1524306932, 2383863133, 1691214502,
    2409139437, 2717551517, 2388061315, 2673933018, 2707096612, 1134185315, 2824645580, 2765556791,
    2732145515, 2212920722, 2887588605, 2009877706, 2782153394, 2602101954, 2631502414, 2190642521,
    2866063845, 2917383511, 2647818634, 3181325437, 2639040807, 1700875385, 2811275462, 937689736,
    2912540840, 2438767159, 2380454053, 2149581824, 1943279235, 1452747737, 1754598970, 2564751734,
    1834200516, 1537186853, 2358510965, 2846090158, 2450681084, 2733390585, 2417124507, 1721756510,
    2211580981, 1516053557, 2241260500, 1968669691, 2434270074, 2087044379, 2509495040, 1945590233,
    2568035009, 1838736468, 2488840777, 2043408565, 2379340281, 698391931,  2241229203, 697195225,
    2060572971, 904033467,  2362683585, 2559937442, 2295496803, 3428518699, 2015510616, 1641242954,
    2271369381, 2149581824, 1556926086, 2182437245, 1489741354, 2955369148, 1385121220, 1645902799,
    1389196635, 1923816461, 1623934207, 2172901982, 1464736915, 2400898366, 1267674170, 2423338162,
    1322683358, 2502816640, 1591178102, 1847524414, 1444647701, 1605133545, 1670763189, 3018134049,
    1776013896, 1779824067, 1582561766, 2270565151, 1590978954, 1291116070, 1448714535, 1666183998,
    1255424198, 2107529775, 1523493001, 2065315382, 1922682921, 2299300886, 2090870949, 2149581824,
    1543808747, 2761759416, 1325825690, 1978041495, 982228544,  2253941443, 1221369290, 2433890700,
    1426908548, 732358047,  1297059083, 2929284248, 1246743735, 1319111393, 1297087558, 2074062415,
    1305762791, 2049168221, 1280744314, 1477792484, 1293384466, 2304818416, 1398487736, 1488257793,
    1066955337, 2467877964, 907512299,  921812172,  823468412,  800722499,  1259845933, 1213807369,
    923857076,  1466586014, 1783722110, 1044890713, 1943861413, 2149581824, 1644824400, 2254195191,
    1841999591, 1299272577, 1615851150, 2350904269, 1674470938, 2971562901, 1804455354, 2786728925,
    1636861260, 1528663375, 1838185720, 1906295419, 1695777949, 1759732849, 1276376118, 1994142856,
    1595145156, 1504306074, 1242788723, 1667908482, 1242919687, 867306433,  1159203503, 882199704,
    1423565384, 1986659448, 991607277,  3566730400, 1071319431, 2510210465, 831914285,  2556560499,
    1263780056, 1316654226, 1914294437, 2149581824, 2299514726, 3206812835, 1897015088, 2480685786,
    1851135668, 2770176947, 2219855454, 895288596,  2412942843, 1507945480, 1679289785, 2401434933,
    1901671764, 1487160268, 1771652322, 2254986195, 1604127888, 1745707956, 2077959203, 1844070170,
    1495096267, 1679133489, 1943616368, 2405209429, 1855808243, 2669497097, 1637571228, 2225812257,
    1511631406, 1490891428, 1662886354, 2275646140, 1327112540, 2011820657, 1641986304, 2740237206,
    2023209125, 2149581824, 2342086563, 2447586335, 2270957338, 2695312273, 2702915294, 2003197037,
    2652468823, 2866352982, 2438786564, 1541041473, 2187423128, 2598535937, 2342620484, 2112083191,
    2355201236, 1830255557, 2153823350, 1722310048, 2283969544, 1384893734, 2275333033, 2836562706,
    2321552199, 1771498664, 2330047218, 1957786802, 2711435906, 3185159544, 2337843773, 1654715395,
    2190836189, 2057840103, 2220474732, 2194345435, 2279559472, 2229272459, 2207735973, 2149581824,
    2552282919, 2586618952, 2757574361, 2874940561, 3193888387, 2762945643, 3378157073, 1876611971,
    3084996031, 2745707183, 2896270689, 1691050914, 2691007736, 2359313393, 2632350868, 2430196694,
    2602910766, 1957004410, 3169149919, 1852203993, 2510682981, 2124590222, 2858640156, 1742211813,
    2833826474, 2308537646, 2846044736, 2114535896, 3046720069, 1205208538, 2866041308, 2505671585,
    2782310765, 2631256831, 2752827686, 1927207986, 2354634917, 2149581824, 2895875820, 1864039469,
    3009425010, 1134613494, 2850020893, 2648867840, 3294549418, 3013610534, 2942557523, 1490643914,
    2942686444, 1696254933, 3051693190, 2066510458, 2946999336, 2057913253, 2733089727, 1775938422,
    2989114197, 1015583912, 2724825849, 1483233903, 2821141142, 2803028989, 3265555008, 2908088996,
    3915409935, 1964608417, 3809991146, 1273537501, 3562078621, 1813825933, 3537389851, 1814168543,
    3117744351, 2670010914, 2375796901, 2149581824, 3327913602, 1507738222, 3114245651, 3265410152,
    3072069048, 1611717784, 3055058259, 1130242988, 2694634744, 2056827999, 2841666722, 1541731588,
    2850128950, 2292259949, 3047269344, 2984903657, 2820494189, 2690784020, 3382833952, 2819224303,
    3038870203, 1974073998, 3030626905, 916239279,  3622029840, 1566588496, 3781091750, 2469229412,
    3725894052, 1323826082, 3373457696, 2838097143, 3642050760, 2061998876, 2887465071, 2334432414,
    2266962085, 2149581824, 0,          0
  ]);

  const SPRING_OFFSETS = [
    [0, -1], [0, 1], [-1, 0], [1, 0],
    [0, -2], [0, 2], [-2, 0], [2, 0],
  ];

  const f32Tmp = new Float32Array(1);
  const u32Tmp = new Uint32Array(f32Tmp.buffer);

  function floatBitsToUint(x) {
    f32Tmp[0] = x;
    return u32Tmp[0];
  }

  function hash4(px, py, out) {
    let vx = (Math.imul(floatBitsToUint(px), 1664525) + 1013904223) >>> 0;
    let vy = (Math.imul(floatBitsToUint(py), 1664525) + 1013904223) >>> 0;
    let vz = (Math.imul(floatBitsToUint(px + py), 1664525) + 1013904223) >>> 0;
    let vw = (Math.imul(0x9e3779b9, 1664525) + 1013904223) >>> 0;
    vx = (vx + Math.imul(vy, vw)) >>> 0;
    vy = (vy + Math.imul(vz, vx)) >>> 0;
    vz = (vz + Math.imul(vx, vy)) >>> 0;
    vw = (vw + Math.imul(vy, vz)) >>> 0;
    vx = (vx ^ (vx >>> 16)) >>> 0;
    vy = (vy ^ (vy >>> 16)) >>> 0;
    vz = (vz ^ (vz >>> 16)) >>> 0;
    vw = (vw ^ (vw >>> 16)) >>> 0;
    vx = (vx + Math.imul(vy, vw)) >>> 0;
    vy = (vy + Math.imul(vz, vx)) >>> 0;
    vz = (vz + Math.imul(vx, vy)) >>> 0;
    vw = (vw + Math.imul(vy, vz)) >>> 0;
    out[0] = (vx >>> 8) * (1.0 / 16777216.0);
    out[1] = (vy >>> 8) * (1.0 / 16777216.0);
    out[2] = (vz >>> 8) * (1.0 / 16777216.0);
    out[3] = (vw >>> 8) * (1.0 / 16777216.0);
  }

  function bsplineBasis(t, out) {
    const s = 1.0 - t;
    const t2 = t * t;
    const t3 = t2 * t;
    out[0] = (s * s * s) / 6.0;
    out[1] = (3.0 * t3 - 6.0 * t2 + 4.0) / 6.0;
    out[2] = (-3.0 * t3 + 3.0 * t2 + 3.0 * t + 1.0) / 6.0;
    out[3] = t3 / 6.0;
  }

  function drivenEdge(row, t, out) {
    const tau = row / 19.0 + t;
    out[0] = 0.0;
    out[1] = K_EDGE_X * (0.5 + 0.5 * Math.sin(11.0 * tau));
    out[2] = K_EDGE_Y * 0.5 * (1.0 + Math.cos(15.0 * tau));
  }

  function latticeHeight(u, T) {
    const bump = u - (Math.sin(0.1 * T) + 0.2) / 1.2;
    return (
      0.24 * (1.0 + Math.tanh(u - 0.5)) * (3.0 + Math.sin(2.0 * T)) * Math.sin(7.85 * u - 2.5 * T - 1.25) +
      0.5 * Math.sin(0.25 * T) +
      Math.exp(-50.0 * bump * bump)
    );
  }

  function dot4(w, arr) {
    return w[0] * arr[0] + w[1] * arr[1] + w[2] * arr[2] + w[3] * arr[3];
  }

  function resolveFlakeMood(outMood, weightsBuf, cachedPreset) {
    const splineCfg = window.SPLINE_SETTINGS;
    const rawPreset = splineCfg && splineCfg.gradientPreset;
    const preset = typeof rawPreset === 'string' ? rawPreset : (rawPreset ? String(rawPreset) : 'default');
    if (preset === cachedPreset) {
      return cachedPreset;
    }
    let h = 18.0;
    if (preset.endsWith('_night')) {
      h = 0.0;
    } else if (preset.endsWith('_day')) {
      h = 12.0;
    }
    const dawn = smoothstep(1.0, 5.0, h);
    const day = smoothstep(7.0, 11.0, h);
    const dusk = smoothstep(13.0, 17.0, h);
    const night = smoothstep(19.0, 23.0, h);
    weightsBuf[0] = 1.0 - dawn + night;
    weightsBuf[1] = dawn * (1.0 - day);
    weightsBuf[2] = day * (1.0 - dusk);
    weightsBuf[3] = dusk * (1.0 - night);

    outMood.exposure = dot4(weightsBuf, K_EXPOSURE) * 1.006;
    outMood.white = dot4(weightsBuf, K_WHITE);
    outMood.turn = dot4(weightsBuf, K_TURN);
    outMood.flake = dot4(weightsBuf, K_FLAKE_SIZE);
    outMood.flare = dot4(weightsBuf, K_FLARE);
    outMood.scaleX = 3.2;
    outMood.scaleY = dot4(weightsBuf, K_SCALE_Y);
    outMood.scaleZ = dot4(weightsBuf, K_SCALE_Z);
    return preset;
  }

  function quatMul(ax, ay, az, aw, bx, by, bz, bw, out) {
    out[0] = aw * bx + bw * ax + (ay * bz - az * by);
    out[1] = aw * by + bw * ay + (az * bx - ax * bz);
    out[2] = aw * bz + bw * az + (ax * by - ay * bx);
    out[3] = aw * bw - (ax * bx + ay * by + az * bz);
  }

  function quatRotateVec(qx, qy, qz, qw, vx, vy, vz, out) {
    const cx = qy * vz - qz * vy;
    const cy = qz * vx - qx * vz;
    const cz = qx * vy - qy * vx;
    const tx = cx + qw * vx;
    const ty = cy + qw * vy;
    const tz = cz + qw * vz;
    out[0] = vx + 2.0 * (qy * tz - qz * ty);
    out[1] = vy + 2.0 * (qz * tx - qx * tz);
    out[2] = vz + 2.0 * (qx * ty - qy * tx);
  }

  function filmTint(nx, ny, out) {
    const phase = Math.hypot(nx, ny) * 1.7;
    const r = 0.5 + 0.5 * Math.cos(2.0 * K_PI * phase);
    const g = 0.5 + 0.5 * Math.cos(2.0 * K_PI * (phase + 0.33));
    const b = 0.5 + 0.5 * Math.cos(2.0 * K_PI * (phase + 0.67));
    out[0] = 1.0 * (0.65 + 0.35 * r * 1.4);
    out[1] = 0.89 * (0.65 + 0.35 * g * 1.4);
    out[2] = 0.85 * (0.65 + 0.35 * b * 1.4);
  }

  function createFlakeSim() {
    // Cloth 19x19 state (kept internal to spawn flakes along the Silk Waves ribbon)
    const clothPos = new Float32Array(CLOTH_COUNT * 3);
    const clothPrevPos = new Float32Array(CLOTH_COUNT * 3);
    const clothNextPos = new Float32Array(CLOTH_COUNT * 3);
    const clothVel = new Float32Array(CLOTH_COUNT * 3);
    const clothNextVel = new Float32Array(CLOTH_COUNT * 3);
    const controlNow = new Float32Array(CLOTH_COUNT * 3);
    const controlPrev = new Float32Array(CLOTH_COUNT * 3);

    for (let idx = 0; idx < CLOTH_COUNT; idx++) {
      const pairBase = (idx >> 1) * 4 + ((idx & 1) ? 2 : 0);
      const wx = K_WARM[pairBase];
      const wy = K_WARM[pairBase + 1];
      const o = idx * 3;
      clothPos[o] = ((wx & 2047) / 2047.0) * 6.2 - 0.5;
      clothPos[o + 1] = (((wx >>> 11) & 2047) / 2047.0) * 2.2 - 0.8;
      clothPos[o + 2] = ((wx >>> 22) / 1023.0) * 1.8 - 0.8;
      clothVel[o] = ((wy & 2047) / 2047.0 - 0.5) * 24.0;
      clothVel[o + 1] = (((wy >>> 11) & 2047) / 2047.0 - 0.5) * 24.0;
      clothVel[o + 2] = ((wy >>> 22) / 1023.0 - 0.5) * 24.0;
    }

    let tCloth = K_START_CLOCK;
    let tClothPrev = K_START_CLOCK - K_STEP;
    let lagCloth = K_START_LAG;
    let clothFrame = 0;

    const h4 = new Float32Array(4);
    const edgeBuf = new Float32Array(3);
    const bx = new Float32Array(4);
    const bz = new Float32Array(4);
    const buSurf = new Float32Array(4);
    const bvSurf = new Float32Array(4);

    function evalControlPoints(posArr, tVal, mood, outCtrl) {
      const T = 10.0 * tVal;
      const fade = clamp01(tVal / K_FADE);
      const rad = (mood.turn * K_PI) / 180.0;
      const sinT = Math.sin(rad);
      const cosT = Math.cos(rad);
      const oneMinusCos = 1.0 - cosT;

      for (let idx = 0; idx < CLOTH_COUNT; idx++) {
        const o = idx * 3;
        const nx = posArr[o];
        const ny = posArr[o + 1];
        const nz = posArr[o + 2];

        const fx = nx - mood.flare;
        const fu = clamp01(fx * 0.2);
        const flare = fx < 0.0 ? 0.3 : 1.3 - Math.cos(fx * K_PI * 0.5) * (1.0 - fu * fu * (3.0 - 2.0 * fu));

        const bxCoord = nx / K_BOX_X;
        const byCoord = (ny * flare - K_ORIGIN_Y) / K_BOX_Y;
        const bzCoord = (nz * flare) / K_BOX_Z;

        const sx = clamp(bxCoord, 0.0, 0.999) * 8.0;
        const sz = clamp(bzCoord, 0.0, 0.999) * 4.0;
        const cellX = Math.floor(sx);
        const cellZ = Math.floor(sz);

        bsplineBasis(sx - cellX, bx);
        bsplineBasis(sz - cellZ, bz);

        let ripplePrev = 0.0;
        let rippleCur = 0.0;
        for (let c = 0; c < 4; c++) {
          const w = 6.28 * clamp(cellZ + c - 1.0, 0.0, 3.0) * 0.25;
          ripplePrev += bz[c] * Math.sin(T + 100.0 - w) * 0.125;
          rippleCur += bz[c] * Math.sin(T - w) * 0.125;
        }

        let shiftX = 0.0;
        let shiftY = 0.0;
        for (let a = 0; a < 4; a++) {
          const u = clamp(cellX + a - 1.0, 0.0, 7.0) * 0.125;
          const hPrev = latticeHeight(u, T + 100.0) + ripplePrev;
          const hCur = latticeHeight(u, T) + rippleCur;
          const h = hPrev + (hCur - hPrev) * fade;
          shiftX += bx[a] * (K_BOX_X * (1.3 * u * u + 0.2 * u - 0.15));
          shiftY += bx[a] * (K_BOX_Y * h + K_ORIGIN_Y);
        }

        const px = (bxCoord + shiftX) * mood.scaleX;
        const py = (byCoord + shiftY) * mood.scaleY;
        const pz = bzCoord * mood.scaleZ;

        const crossX = K_AXIS_Y * pz - K_AXIS_Z * py;
        const crossY = K_AXIS_Z * px - K_AXIS_X * pz;
        const crossZ = K_AXIS_X * py - K_AXIS_Y * px;
        const axisDot = K_AXIS_X * px + K_AXIS_Y * py + K_AXIS_Z * pz;

        outCtrl[o] = px * cosT + crossX * sinT + K_AXIS_X * axisDot * oneMinusCos + K_OFFSET_X;
        outCtrl[o + 1] = py * cosT + crossY * sinT + K_AXIS_Y * axisDot * oneMinusCos + K_OFFSET_Y;
        outCtrl[o + 2] = pz * cosT + crossZ * sinT + K_AXIS_Z * axisDot * oneMinusCos + K_OFFSET_Z;
      }
    }

    function stepClothOnce(steps) {
      clothPrevPos.set(clothPos);
      tClothPrev = tCloth;
      const sqrtSteps = Math.sqrt(steps);
      let nextT = tCloth + K_STEP * steps;
      if (nextT > K_WRAP) nextT = 0.0;
      const nextLag = lagCloth + (nextT - lagCloth) * (1.0 - Math.pow(0.9, steps));

      for (let row = 0; row < CLOTH_N; row++) {
        for (let col = 0; col < CLOTH_N; col++) {
          const idx = row * CLOTH_N + col;
          const o = idx * 3;
          const nx = clothPos[o];
          const ny = clothPos[o + 1];
          const nz = clothPos[o + 2];

          let fx = 0.0;
          let fy = 0.0;
          let fz = 0.0;
          for (let s = 0; s < 8; s++) {
            const orow = row + SPRING_OFFSETS[s][0];
            const ocol = col + SPRING_OFFSETS[s][1];
            if (orow >= 0 && orow < CLOTH_N && ocol >= 0 && ocol < CLOTH_N) {
              const oo = (orow * CLOTH_N + ocol) * 3;
              const dx = clothPos[oo] - nx;
              const dy = clothPos[oo + 1] - ny;
              const dz = clothPos[oo + 2] - nz;
              const len = Math.max(Math.hypot(dx, dy, dz), 1e-6);
              const springRest = s < 4 ? K_REST : K_REST * 2.0;
              const springTension = s < 4 ? K_TENSION : K_TENSION * 10.0;
              const k = ((len - springRest) * springTension) / len;
              fx += dx * k;
              fy += dy * k;
              fz += dz * k;
            }
          }

          hash4(idx + 32768, clothFrame, h4);
          let vx = clothVel[o] + steps * fx + sqrtSteps * K_PUSH * (h4[0] * 2.0 - 1.0);
          let vy = clothVel[o + 1] + steps * fy + sqrtSteps * K_PUSH * (h4[1] * 2.0 - 1.0);
          let vz = clothVel[o + 2] + steps * fz + sqrtSteps * K_PUSH * (h4[2] * 2.0 - 1.0);

          let px = nx + vx * (K_STEP * steps);
          let py = ny + vy * (K_STEP * steps);
          let pz = nz + vz * (K_STEP * steps);

          const damp = K_DAMPING * steps;
          vx -= vx * damp;
          vy -= vy * damp;
          vz -= vz * damp;

          if (col === 0) {
            vx += K_PULL * steps;
          }
          if (col === CLOTH_N - 1) {
            drivenEdge(row, nextLag, edgeBuf);
            px = edgeBuf[0];
            py = edgeBuf[1];
            pz = edgeBuf[2];
            vx = 0.0;
            vy = 0.0;
            vz = 0.0;
          }

          clothNextPos[o] = px;
          clothNextPos[o + 1] = py;
          clothNextPos[o + 2] = pz;
          clothNextVel[o] = vx;
          clothNextVel[o + 1] = vy;
          clothNextVel[o + 2] = vz;
        }
      }

      clothPos.set(clothNextPos);
      clothVel.set(clothNextVel);
      tCloth = nextT;
      lagCloth = nextLag;
      clothFrame++;
    }

    function evalSurface(ctrlArr, uvX, uvY, outPos) {
      const cx = Math.min(uvX | 0, 15);
      const cy = Math.min(uvY | 0, 15);
      bsplineBasis(uvX - cx, buSurf);
      bsplineBasis(uvY - cy, bvSurf);
      let px = 0.0;
      let py = 0.0;
      let pz = 0.0;
      for (let a = 0; a < 4; a++) {
        let rx = 0.0;
        let ry = 0.0;
        let rz = 0.0;
        const rowIdx = Math.min(cy + a, CLOTH_N - 1);
        for (let b = 0; b < 4; b++) {
          const colIdx = Math.min(cx + b, CLOTH_N - 1);
          const o = (rowIdx * CLOTH_N + colIdx) * 3;
          const w = buSurf[b];
          rx += w * ctrlArr[o];
          ry += w * ctrlArr[o + 1];
          rz += w * ctrlArr[o + 2];
        }
        const wb = bvSurf[a];
        px += wb * rx;
        py += wb * ry;
        pz += wb * rz;
      }
      outPos[0] = px;
      outPos[1] = py;
      outPos[2] = pz;
    }

    // Pre-allocated mood & step output buffers (zero per-frame allocations)
    const moodWeights = new Float32Array(4);
    const cachedMood = {
      exposure: 0.0,
      white: 0.0,
      turn: 0.0,
      flake: 0.0,
      flare: 0.0,
      scaleX: 3.2,
      scaleY: 0.0,
      scaleZ: 0.0,
    };
    let cachedPreset = resolveFlakeMood(cachedMood, moodWeights, null);
    const stepResult = { visibleCount: 0, mood: cachedMood };

    // Build initial past & current control points matching BufferA.glsl frame 0 (`fresh = true`).
    const pastClothPos = new Float32Array(CLOTH_COUNT * 3);
    for (let row = 0; row < CLOTH_N; row++) {
      for (let col = 0; col < CLOTH_N; col++) {
        const o = (row * CLOTH_N + col) * 3;
        if (col === CLOTH_N - 1) {
          drivenEdge(row, K_START_LAG - K_STEP, edgeBuf);
          pastClothPos[o] = edgeBuf[0];
          pastClothPos[o + 1] = edgeBuf[1];
          pastClothPos[o + 2] = edgeBuf[2];
        } else {
          pastClothPos[o] = clothPos[o] - clothVel[o] * K_STEP;
          pastClothPos[o + 1] = clothPos[o + 1] - clothVel[o + 1] * K_STEP;
          pastClothPos[o + 2] = clothPos[o + 2] - clothVel[o + 2] * K_STEP;
        }
      }
    }
    clothPrevPos.set(pastClothPos);
    evalControlPoints(pastClothPos, K_START_CLOCK - K_STEP, cachedMood, controlPrev);
    evalControlPoints(clothPos, K_START_CLOCK, cachedMood, controlNow);

    let controlNowFrame = 0;
    let controlPrevFrame = -1;
    let controlMoodTurn = cachedMood.turn;
    let controlMoodFlare = cachedMood.flare;
    let controlMoodScaleX = cachedMood.scaleX;
    let controlMoodScaleY = cachedMood.scaleY;
    let controlMoodScaleZ = cachedMood.scaleZ;

    function ensureControlsSynced(mood) {
      const moodSame =
        controlMoodTurn === mood.turn &&
        controlMoodFlare === mood.flare &&
        controlMoodScaleX === mood.scaleX &&
        controlMoodScaleY === mood.scaleY &&
        controlMoodScaleZ === mood.scaleZ;

      if (moodSame && controlNowFrame === clothFrame && controlPrevFrame === clothFrame - 1) {
        return;
      }

      if (moodSame && controlNowFrame === clothFrame - 1) {
        controlPrev.set(controlNow);
      } else {
        evalControlPoints(clothPrevPos, tClothPrev, mood, controlPrev);
      }
      evalControlPoints(clothPos, tCloth, mood, controlNow);

      controlNowFrame = clothFrame;
      controlPrevFrame = clothFrame - 1;
      controlMoodTurn = mood.turn;
      controlMoodFlare = mood.flare;
      controlMoodScaleX = mood.scaleX;
      controlMoodScaleY = mood.scaleY;
      controlMoodScaleZ = mood.scaleZ;
    }

    // Flake buffers (dynamically grown if count slider increases)
    let capacity = 0;
    let activeCount = 0;
    let place = new Float32Array(0);       // x, y, z, age
    let motion = new Float32Array(0);      // vx, vy, vz, rate
    let orientation = new Float32Array(0); // qx, qy, qz, qw
    let driftCache = new Float32Array(0);  // fixed Box-Muller per-flake drift

    const ha = new Float32Array(4);
    const hb = new Float32Array(4);
    const hc = new Float32Array(4);
    const hd = new Float32Array(4);
    const nowPos = new Float32Array(3);
    const prevPos = new Float32Array(3);
    const qSpin = new Float32Array(4);
    const qMulOut = new Float32Array(4);
    const faceVec = new Float32Array(3);
    const turnedAxis = new Float32Array(3);
    const tintVec = new Float32Array(3);

    function computeDriftForId(id, outOffset) {
      hash4(id + 40960.0, 7.0, hd);
      const r0 = Math.sqrt(-2.0 * Math.log(Math.max(hd[0], 1e-7)));
      const r1 = Math.sqrt(-2.0 * Math.log(Math.max(hd[2], 1e-7)));
      driftCache[outOffset] = r0 * Math.cos(2.0 * K_PI * hd[1]) * 0.00052;
      driftCache[outOffset + 1] = r0 * Math.sin(2.0 * K_PI * hd[1]) * 0.00052;
      driftCache[outOffset + 2] = r1 * Math.cos(2.0 * K_PI * hd[3]) * 0.00052;
    }

    function spawnFlake(id, steps, settled, frameNum) {
      hash4(id + 8192.0, frameNum, ha);
      hash4(id + 16384.0, frameNum, hb);
      hash4(id + 24576.0, frameNum, hc);

      // birth_vertex() from BufferA.glsl
      let vxIdx = (ha[0] * 127.0) | 0;
      let vyIdx = (ha[1] * 127.0) | 0;
      const frameTicks = Math.floor(tCloth / K_STEP);
      const slot = Math.floor(frameTicks / 300.0);
      const since = frameTicks - slot * 300.0;
      hash4(slot, 4242.0, hd);
      const start = Math.floor(hd[2] * 127.0);
      const step = Math.floor((since - Math.floor(hd[0] * 34.0)) * 0.5);
      const streakLen = Math.min(Math.floor(80.0 * (2.0 * hd[3] - 1.0)) + 100.0, 128.0 - start);
      if (step >= 0.0 && step < streakLen && hc[3] < 0.06) {
        vxIdx = Math.min(127, (start + step) | 0);
        vyIdx = Math.min(127, Math.floor(hd[1] * 127.0));
      }

      const uvX = (vxIdx >> 3) + (vxIdx & 7) * (16.0 / 127.0);
      const uvY = (vyIdx >> 3) + (vyIdx & 7) * (16.0 / 127.0);
      evalSurface(controlNow, uvX, uvY, nowPos);
      evalSurface(controlPrev, uvX, uvY, prevPos);

      const o4 = id * 4;
      const r1 = Math.sqrt(Math.max(0.0, 1.0 - hc[0]));
      const r2 = Math.sqrt(Math.max(0.0, hc[0]));
      orientation[o4] = r1 * Math.sin(2.0 * K_PI * hc[1]);
      orientation[o4 + 1] = r1 * Math.cos(2.0 * K_PI * hc[1]);
      orientation[o4 + 2] = r2 * Math.sin(2.0 * K_PI * hc[2]);
      orientation[o4 + 3] = r2 * Math.cos(2.0 * K_PI * hc[2]);

      const rate = Math.max(0.001, 0.0029 * (1.0 + 0.5 * (2.0 * hb[2] - 1.0)));
      const invDt = 1.0 / (Math.max(steps, 1e-6) * K_TICK);
      const dx = (nowPos[0] - prevPos[0]) * invDt;
      const dy = (nowPos[1] - prevPos[1]) * invDt;
      const dz = (nowPos[2] - prevPos[2]) * invDt;
      const pace = Math.hypot(dx, dy, dz);

      if (steps < 1e-3 || pace < 1e-4) {
        place[o4] = nowPos[0];
        place[o4 + 1] = nowPos[1];
        place[o4 + 2] = nowPos[2] + 2.0;
        place[o4 + 3] = 1.0;
        motion[o4] = 0.0;
        motion[o4 + 1] = 0.0;
        motion[o4 + 2] = 0.0;
        motion[o4 + 3] = rate;
        return;
      }

      const flip = hb[0] < 0.17 ? -1.0 : 1.0;
      const ax = (dx / pace) * flip;
      const ay = (dy / pace) * flip;
      const az = (dz / pace) * flip;

      const s1x = 0.0, s1y = az, s1z = -ay;
      const s2x = -az, s2y = 0.0, s2z = ax;
      const s3x = ay, s3y = -ax, s3z = 0.0;
      const l1 = s1y * s1y + s1z * s1z;
      const l2 = s2x * s2x + s2z * s2z;
      const l3 = s3x * s3x + s3y * s3y;

      let sx, sy, sz, sl;
      if (l1 >= l2 && l1 >= l3) {
        sx = s1x; sy = s1y; sz = s1z; sl = Math.sqrt(l1);
      } else if (l2 >= l3) {
        sx = s2x; sy = s2y; sz = s2z; sl = Math.sqrt(l2);
      } else {
        sx = s3x; sy = s3y; sz = s3z; sl = Math.sqrt(l3);
      }
      sl = Math.max(sl, 1e-6);
      sx /= sl; sy /= sl; sz /= sl;

      const tx = ay * sz - az * sy;
      const ty = az * sx - ax * sz;
      const tz = ax * sy - ay * sx;

      const tilt = ha[2] * ((52.0 * K_PI) / 180.0);
      const around = ha[3] * 2.0 * K_PI;
      const cosTilt = Math.cos(tilt);
      const sinTilt = Math.sin(tilt);
      const cosAround = Math.cos(around);
      const sinAround = Math.sin(around);

      const dirX = ax * cosTilt + (sx * cosAround + tx * sinAround) * sinTilt;
      const dirY = ay * cosTilt + (sy * cosAround + ty * sinAround) * sinTilt;

      const speed = Math.max(0.15, Math.sqrt(pace * 0.19 * (1.0 + 0.28 * (2.0 * hb[1] - 1.0))));
      const vx = dirX * speed;
      const vy = dirY * speed;
      const age = settled ? hb[3] : 0.0;
      const advance = K_TICK * (age / rate);

      place[o4] = nowPos[0] + vx * advance;
      place[o4 + 1] = nowPos[1] + vy * advance;
      place[o4 + 2] = nowPos[2] + 2.0;
      place[o4 + 3] = age;
      motion[o4] = vx;
      motion[o4 + 1] = vy;
      motion[o4 + 2] = 0.0;
      motion[o4 + 3] = rate;
    }

    function ensureCapacity(desiredCount, mood) {
      const target = Math.max(1, desiredCount | 0);
      if (target <= capacity) {
        activeCount = target;
        return;
      }
      const nextCap = Math.max(target, capacity === 0 ? target : capacity * 2);
      const nextPlace = new Float32Array(nextCap * 4);
      const nextMotion = new Float32Array(nextCap * 4);
      const nextOrient = new Float32Array(nextCap * 4);
      const nextDrift = new Float32Array(nextCap * 3);

      if (capacity > 0) {
        nextPlace.set(place);
        nextMotion.set(motion);
        nextOrient.set(orientation);
        nextDrift.set(driftCache);
      }

      const oldCap = capacity;
      place = nextPlace;
      motion = nextMotion;
      orientation = nextOrient;
      driftCache = nextDrift;
      capacity = nextCap;
      activeCount = target;

      if (oldCap < capacity) {
        ensureControlsSynced(mood);
        for (let id = oldCap; id < capacity; id++) {
          computeDriftForId(id, id * 3);
          spawnFlake(id, 1.0, true, 0);
        }
      }
    }

    let prevTimeSec = null;
    let simFrame = 1;

    function stepAndPack(settings, timeSec, canvasWidth, canvasHeight, outInstanceData, pointerState) {
      cachedPreset = resolveFlakeMood(cachedMood, moodWeights, cachedPreset);
      const mood = cachedMood;
      const desired = Math.max(1, settings.count | 0);
      ensureCapacity(desired, mood);

      const dt = prevTimeSec === null ? 1.0 / 60.0 : clamp(timeSec - prevTimeSec, 0.0, 0.133);
      prevTimeSec = timeSec;

      const speedMul = Math.max(0.0, num(settings.flowSpeed, 0.18) / 0.18);
      const steps = clamp(dt * 60.0 * speedMul, 0.0, 8.0);
      const interactionStrength = clamp(num(settings.interactionStrength, 1.0), 0.0, 3.0);

      const stretch = (16.0 / 9.0) * (canvasHeight / Math.max(canvasWidth, 1));
      const outScaleX = stretch >= 1.0 ? stretch : 1.0;
      const outScaleY = stretch >= 1.0 ? 1.0 : 1.0 / stretch;
      const aspect = canvasWidth / Math.max(canvasHeight, 1);

      const ptrX = pointerState ? pointerState.x : 0.0;
      const ptrY = pointerState ? pointerState.y : 0.0;
      const ptrVx = pointerState ? pointerState.vx : 0.0;
      const ptrVy = pointerState ? pointerState.vy : 0.0;
      const ptrPulse = pointerState ? pointerState.pulse : 0.0;
      const rawPtrSpeed = Math.hypot(ptrVx, ptrVy);
      const ptrSpeed = Math.min(rawPtrSpeed, 6.0);
      const hasPointer =
        interactionStrength > 0.0 &&
        pointerState !== null &&
        pointerState !== undefined &&
        (rawPtrSpeed >= 1e-4 || ptrPulse >= 1e-4);

      let lastSubSteps = 1.0;
      if (steps > 0.0) {
        const subCount = Math.max(1, Math.ceil(steps));
        const subStep = steps / subCount;
        lastSubSteps = subStep;
        for (let s = 0; s < subCount; s++) {
          stepClothOnce(subStep);
        }

        const sqrtSteps = Math.sqrt(steps);
        const radius = 0.28;
        const radiusSq = radius * radius;
        for (let id = 0; id < activeCount; id++) {
          const o4 = id * 4;
          const o3 = id * 3;
          hash4(id, simFrame, h4);
          let vx = motion[o4] + K_TICK * (sqrtSteps * K_KICK * (h4[0] * 2.0 - 1.0) - steps * K_DRAG * motion[o4]) + steps * driftCache[o3];
          let vy = motion[o4 + 1] + K_TICK * (sqrtSteps * K_KICK * (h4[1] * 2.0 - 1.0) + steps * (K_GRAVITY - K_DRAG * motion[o4 + 1])) + steps * driftCache[o3 + 1];
          let vz = motion[o4 + 2] + K_TICK * (sqrtSteps * K_KICK * (h4[2] * 2.0 - 1.0) - steps * K_DRAG * motion[o4 + 2]) + steps * driftCache[o3 + 2];

          let extraSpin = 0.0;
          if (hasPointer) {
            const camZ = place[o4 + 2] - K_EYE_Z;
            const clipW = -camZ;
            if (clipW > 0.25) {
              const flakeNdcX = (K_FOCAL_X * (place[o4] - K_EYE_X) * outScaleX) / clipW;
              const flakeNdcY = (K_FOCAL_Y * (place[o4 + 1] - K_EYE_Y) * outScaleY) / clipW;
              const dxNdc = (flakeNdcX - ptrX) * aspect;
              const dyNdc = flakeNdcY - ptrY;
              const distSq = dxNdc * dxNdc + dyNdc * dyNdc;
              if (distSq < radiusSq) {
                const dist = Math.sqrt(distSq);
                const falloff = 1.0 - dist / radius;
                const w = falloff * falloff;
                const invDist = dist > 1e-4 ? 1.0 / dist : 0.0;
                const rx = dxNdc * invDist;
                const ry = dyNdc * invDist;
                const depthWeight = clamp(8.0 / clipW, 0.35, 1.35);
                const radialMag = w * (ptrSpeed * 0.16 + ptrPulse * 1.2) * depthWeight * interactionStrength;
                const swirl = (h4[3] - 0.5) * w * (ptrSpeed * 0.14 + ptrPulse * 0.65) * interactionStrength;
                const wake = w * 0.22 * depthWeight * interactionStrength;

                vx = clamp(vx + (rx * radialMag - ry * swirl + ptrVx * wake) * steps, -4.5, 4.5);
                vy = clamp(vy + (ry * radialMag + rx * swirl + ptrVy * wake) * steps, -4.5, 4.5);
                extraSpin = (radialMag + ptrSpeed * w * 0.08) * 0.035;
              }
            }
          }

          const px = place[o4] + steps * K_TICK * vx;
          const py = place[o4 + 1] + steps * K_TICK * vy;
          const pz = place[o4 + 2] + steps * K_TICK * vz;
          const age = place[o4 + 3] + steps * motion[o4 + 3];

          if (
            age > 0.99999 ||
            px < K_LOW_X || py < K_LOW_Y || pz < K_LOW_Z ||
            px > K_HIGH_X || py > K_HIGH_Y || pz > K_HIGH_Z
          ) {
            ensureControlsSynced(mood);
            spawnFlake(id, lastSubSteps, false, simFrame);
          } else {
            place[o4] = px;
            place[o4 + 1] = py;
            place[o4 + 2] = pz;
            place[o4 + 3] = age;
            motion[o4] = vx;
            motion[o4 + 1] = vy;
            motion[o4 + 2] = vz;

            const spx = Math.sin(0.74 * K_PI * age);
            const spy = Math.cos(0.34 * K_PI * age);
            const spz = Math.cos(0.62 * K_PI * age);
            const spLen = Math.hypot(spx, spy, spz);
            const angle = spLen * K_SPIN * steps + extraSpin;
            if (spLen > 1e-8 && angle > 1e-8) {
              const half = 0.5 * angle;
              const s = Math.sin(half) / spLen;
              qSpin[0] = spx * s;
              qSpin[1] = spy * s;
              qSpin[2] = spz * s;
              qSpin[3] = Math.cos(half);
              quatMul(
                qSpin[0], qSpin[1], qSpin[2], qSpin[3],
                orientation[o4], orientation[o4 + 1], orientation[o4 + 2], orientation[o4 + 3],
                qMulOut
              );
              const qLen = Math.max(Math.hypot(qMulOut[0], qMulOut[1], qMulOut[2], qMulOut[3]), 1e-8);
              orientation[o4] = qMulOut[0] / qLen;
              orientation[o4 + 1] = qMulOut[1] / qLen;
              orientation[o4 + 2] = qMulOut[2] / qLen;
              orientation[o4 + 3] = qMulOut[3] / qLen;
            }
          }
        }
        simFrame++;
      }

      if (pointerState) {
        const decay = Math.exp(-dt * 8.0);
        pointerState.vx *= decay;
        pointerState.vy *= decay;
        pointerState.pulse *= Math.exp(-dt * 10.0);
        if (Math.abs(pointerState.vx) < 1e-4) pointerState.vx = 0.0;
        if (Math.abs(pointerState.vy) < 1e-4) pointerState.vy = 0.0;
        if (pointerState.pulse < 1e-4) pointerState.pulse = 0.0;
      }

      // Pack visible flakes matching BufferB.glsl `flake_item()`
      const glitterGain = Math.max(0.0, num(settings.opacity, 1.0));
      const sizeScale = clamp(num(settings.sizeBase, 1.0), 0.05, 5.0);
      const haloGainScale = clamp(num(settings.sizeVar, 1.0), 0.0, 5.0);

      let visibleCount = 0;
      for (let id = 0; id < activeCount; id++) {
        const o4 = id * 4;
        const pz = place[o4 + 2];
        if (pz >= K_EYE_Z - 0.5) continue;

        const px = place[o4];
        const py = place[o4 + 1];
        const clipW = K_EYE_Z - pz;
        const ndcX = (K_FOCAL_X * (px - K_EYE_X) * outScaleX) / clipW;
        const ndcY = (K_FOCAL_Y * (py - K_EYE_Y) * outScaleY) / clipW;
        if (Math.abs(ndcX) > 1.25 || Math.abs(ndcY) > 1.25) continue;

        const age = place[o4 + 3];

        const tx = K_EYE_X - px;
        const ty = K_EYE_Y - py;
        const tz = K_EYE_Z - pz;
        const d = Math.max(Math.hypot(tx, ty, tz), 1e-4);
        const ex = tx / d;
        const ey = ty / d;
        const ez = tz / d;

        const near = clamp01((d - K_FOCUS_1) / (K_FOCUS_0 - K_FOCUS_1));
        const far = clamp01((d - K_FOCUS_2) / (K_FOCUS_3 - K_FOCUS_2));
        const nearBlur = Math.pow(near, 2.5);
        const farBlur = Math.pow(far, 1.8);

        const baseSize = mood.flake * sizeScale;
        const size = baseSize + (0.077 * sizeScale - baseSize) * nearBlur;
        const sizeDof = size + (0.87 * sizeScale - size) * farBlur;
        const angle = (2.0 * Math.atan(sizeDof / d)) / 0.925;
        const facingCam = clamp01((d - K_FOCUS_2 + 0.4) / 0.2);

        const qx = orientation[o4];
        const qy = orientation[o4 + 1];
        const qz = orientation[o4 + 2];
        const qw = orientation[o4 + 3];
        const mixT = clamp01(angle * 13.2 + nearBlur * 0.72 + facingCam);
        let tqx = qx * (1.0 - mixT);
        let tqy = qy * (1.0 - mixT);
        let tqz = qz * (1.0 - mixT);
        let tqw = qw * (1.0 - mixT) + mixT;
        const tqLen = Math.max(Math.hypot(tqx, tqy, tqz, tqw), 1e-8);
        tqx /= tqLen; tqy /= tqLen; tqz /= tqLen; tqw /= tqLen;

        quatRotateVec(qx, qy, qz, qw, 0.0, 0.0, 1.0, faceVec);
        quatRotateVec(tqx, tqy, tqz, tqw, 0.0, 0.0, 1.0, turnedAxis);

        const edgeX = clamp01(5.0 * Math.min(px - K_LOW_X, K_HIGH_X - px));
        const edgeY = clamp01(5.0 * Math.min(py - K_LOW_Y, K_HIGH_Y - py));
        const edgeZ = clamp01(5.0 * Math.min(pz - K_LOW_Z, K_HIGH_Z - pz));
        const fadeBox =
          edgeX * edgeX * (3.0 - 2.0 * edgeX) *
          edgeY * edgeY * (3.0 - 2.0 * edgeY) *
          edgeZ * edgeZ * (3.0 - 2.0 * edgeZ);

        const shell = 1.0 + clamp01((d - K_FOCUS_2 + 0.2) / 0.2) - clamp01((d - K_FOCUS_2 + 0.6) / 0.2);
        const common =
          Math.min(age, 0.02) * 50.0 *
          (1.0 - Math.max(age - 0.94, 0.0) / 0.06) *
          shell *
          (1.0 - clamp01(far * angle * 13.9)) *
          (1.0 - clamp01(near * angle * 6.24)) *
          fadeBox;

        const eyeDotTurned = Math.abs(ex * turnedAxis[0] + ey * turnedAxis[1] + ez * turnedAxis[2]);
        const spriteAlpha = (1.0 - Math.pow(clamp01(1.0 - eyeDotTurned), 4.0 / 3.0)) * common;
        const haloAlpha = (1.0 - Math.pow(clamp01(1.0 - Math.abs(ez)), 4.0 / 3.0)) * common;

        let lx = K_LAMP_X - px;
        let ly = K_LAMP_Y - py;
        let lz = K_LAMP_Z - pz;
        const lLen = Math.max(Math.hypot(lx, ly, lz), 1e-6);
        lx /= lLen; ly /= lLen; lz /= lLen;

        let hx = lx + ex;
        let hy = ly + ey;
        let hz = lz + ez;
        const hLen = Math.max(Math.hypot(hx, hy, hz), 1e-6);
        hx /= hLen; hy /= hLen; hz /= hLen;

        const fDotH = Math.abs(faceVec[0] * hx + faceVec[1] * hy + faceVec[2] * hz);
        const highlight = Math.pow(fDotH, 35.0);

        const side = sizeDof * K_FOCAL_Y * outScaleY * 0.5 * canvasHeight / Math.max(d, 0.1);
        const grow = Math.max(2.0 / Math.max(side, 1e-4), 1.0);
        const spriteSize = sizeDof * grow;
        const spriteGain = (spriteAlpha / (grow * grow)) * glitterGain;

        filmTint(faceVec[0], faceVec[1], tintVec);
        const haloScale = 0.039 * highlight * 75.0;
        const haloMul = haloAlpha * 0.16 * glitterGain * haloGainScale;
        const hr = haloMul * (1.0 - Math.exp(-haloScale * tintVec[0]));
        const hg = haloMul * (1.0 - Math.exp(-haloScale * tintVec[1]));
        const hbVal = haloMul * (1.0 - Math.exp(-haloScale * tintVec[2]));
        const haloSize = sizeDof * 5.4 * highlight * haloGainScale;

        const spriteOn = spriteGain > 0.1 / 255.0;
        const haloOn = haloSize > 1e-5 && Math.max(hr, hg, hbVal) > 0.1 / 255.0;
        if (!spriteOn && !haloOn) continue;

        const outBase = visibleCount * 18;
        outInstanceData[outBase] = px;
        outInstanceData[outBase + 1] = py;
        outInstanceData[outBase + 2] = pz;
        outInstanceData[outBase + 3] = spriteOn ? spriteSize : 0.0;

        outInstanceData[outBase + 4] = tqx;
        outInstanceData[outBase + 5] = tqy;
        outInstanceData[outBase + 6] = tqz;
        outInstanceData[outBase + 7] = tqw;

        outInstanceData[outBase + 8] = faceVec[0];
        outInstanceData[outBase + 9] = faceVec[1];
        outInstanceData[outBase + 10] = faceVec[2];
        outInstanceData[outBase + 11] = spriteOn ? spriteGain : 0.0;

        outInstanceData[outBase + 12] = haloOn ? hr : 0.0;
        outInstanceData[outBase + 13] = haloOn ? hg : 0.0;
        outInstanceData[outBase + 14] = haloOn ? hbVal : 0.0;
        outInstanceData[outBase + 15] = haloOn ? haloSize : 0.0;

        outInstanceData[outBase + 16] = clamp01(nearBlur + farBlur);
        outInstanceData[outBase + 17] = 0.85 + (3.8 - 0.85) * nearBlur;
        visibleCount++;
      }

      stepResult.visibleCount = visibleCount;
      stepResult.mood = mood;
      return stepResult;
    }

    return { stepAndPack };
  }

  window.createParticlesLayer = function createParticlesLayer(gl, canvas) {
    const settings = window.PARTICLE_SETTINGS;
    if (!settings) throw new Error('Missing PARTICLE_SETTINGS');

    const ptProg = link(
      gl,
      `#version 300 es
       precision highp float;

       in vec2 aCorner;
       in vec4 aPlace;
       in vec4 aTurned;
       in vec4 aFaceGain;
       in vec4 aHalo;
       in vec2 aDisc;

       uniform vec2 uResolution;

       const float kFocalY = 2.00569;
       const float kFocalX = 2.00569 / (16.0 / 9.0);
       const vec3 kEye = vec3(0.0, 0.0, 2.0);

       out vec4 vPlace;
       out vec4 vTurned;
       out vec4 vFaceGain;
       out vec4 vHalo;
       out vec2 vDisc;
       out vec2 vNdc;

       vec3 rotateQ(vec4 q, vec3 v) {
         return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
       }

       vec2 output_scale(vec2 res) {
         float stretch = (16.0 / 9.0) * res.y / max(res.x, 1.0);
         return stretch >= 1.0 ? vec2(stretch, 1.0) : vec2(1.0, 1.0 / stretch);
       }

       vec2 to_ndc(vec3 camPos, vec2 outScale) {
         vec4 clip = vec4(kFocalX * camPos.x, kFocalY * camPos.y, -1.0002 * camPos.z - 0.2002, -camPos.z);
         return (clip.xy * outScale) / max(clip.w, 0.05);
       }

       void main() {
         vec2 outScale = output_scale(uResolution);
         vec3 p = aPlace.xyz;
         float spriteSize = aPlace.w;
         float haloSize = aHalo.w;

         vec3 xAxis = rotateQ(aTurned, vec3(1.0, 0.0, 0.0));
         vec3 yAxis = rotateQ(aTurned, vec3(0.0, 1.0, 0.0));

         vec2 minNdc = vec2(1e6);
         vec2 maxNdc = vec2(-1e6);
         bool valid = false;

         for (int corner = 0; corner < 8; ++corner) {
           bool isHalo = corner >= 4;
           if (isHalo ? (haloSize <= 0.0) : (spriteSize <= 0.0)) continue;
           vec2 c = vec2(float(corner & 1), float((corner >> 1) & 1)) - 0.5;
           vec3 worldPt = isHalo
             ? (p + haloSize * vec3(c, 0.0))
             : (p + spriteSize * (c.x * xAxis + c.y * yAxis));
           vec3 camPt = worldPt - kEye;
           if (-camPt.z < 0.1) continue;
           vec2 ndc = to_ndc(camPt, outScale);
           minNdc = min(minNdc, ndc);
           maxNdc = max(maxNdc, ndc);
           valid = true;
         }

         if (!valid) {
           gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
           vNdc = vec2(2.0);
           return;
         }

         // Pad slightly (1.5 px) so rasterization never clips antialiasing along rotated sprite edges.
         vec2 pad = vec2(3.0) / max(uResolution, vec2(1.0));
         minNdc -= pad;
         maxNdc += pad;

         vec2 ndcPos = mix(minNdc, maxNdc, aCorner * 0.5 + 0.5);
         gl_Position = vec4(ndcPos, 0.0, 1.0);
         vNdc = ndcPos;
         vPlace = aPlace;
         vTurned = aTurned;
         vFaceGain = aFaceGain;
         vHalo = aHalo;
         vDisc = aDisc;
       }`,
      `#version 300 es
       precision highp float;

       in vec4 vPlace;
       in vec4 vTurned;
       in vec4 vFaceGain;
       in vec4 vHalo;
       in vec2 vDisc;
       in vec2 vNdc;

       out vec4 oColor;

       uniform vec2 uResolution;
       uniform float uExposure;
       uniform float uWhite;
       uniform float uHighlightScale;

       const float kPi = 3.14159265;
       const float kFocalY = 2.00569;
       const float kFocalX = 2.00569 / (16.0 / 9.0);
       const vec3 kEye = vec3(0.0, 0.0, 2.0);
       const vec3 kLamp = vec3(4.2, 2.6, -7.6);

       vec3 rotateQ(vec4 q, vec3 v) {
         return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
       }

       vec2 output_scale(vec2 res) {
         float stretch = (16.0 / 9.0) * res.y / max(res.x, 1.0);
         return stretch >= 1.0 ? vec2(stretch, 1.0) : vec2(1.0, 1.0 / stretch);
       }

       vec3 film_tint(vec3 normal) {
         vec3 film = 0.5 + 0.5 * cos(2.0 * kPi * (length(normal.xy) * 1.7 + vec3(0.0, 0.33, 0.67)));
         return vec3(1.0, 0.89, 0.85) * mix(vec3(1.0), film * 1.4, 0.35);
       }

       vec3 tone_compress(vec3 radiance) {
         vec3 x = max(uExposure * radiance, 0.0);
         vec3 t = x * (1.0 + x / (uWhite * uWhite)) / (1.0 + x);
         return clamp(t / (1.0 + t * 0.45), 0.0, 1.0);
       }

       void main() {
         vec2 outScale = output_scale(uResolution);
         vec2 scaledNdc = vNdc / outScale;
         vec3 ray = vec3(scaledNdc.x / kFocalX, scaledNdc.y / kFocalY, -1.0);

         vec3 p = vPlace.xyz;
         float spriteSize = vPlace.w;
         float spriteGain = vFaceGain.w;
         vec3 colour = vec3(0.0);

         if (spriteGain > 0.0 && spriteSize > 0.0) {
           vec3 n = rotateQ(vTurned, vec3(0.0, 0.0, 1.0));
           float facing = dot(ray, n);
           if (abs(facing) > 1e-6) {
             vec3 hit = kEye + ray * (dot(p - kEye, n) / facing) - p;
             vec2 uv = vec2(
               dot(hit, rotateQ(vTurned, vec3(1.0, 0.0, 0.0))),
               dot(hit, rotateQ(vTurned, vec3(0.0, 1.0, 0.0)))
             ) / spriteSize + 0.5;
             if (all(greaterThanEqual(uv, vec2(0.0))) && all(lessThan(uv, vec2(1.0)))) {
               float r = length(uv * 2.0 - 1.0);
               float width = 0.05 + 0.63 * vDisc.x;
               float t = clamp((r - 0.5 + width) / (2.0 * width), 0.0, 1.0);
               float disc = 1.0 - t * t * (3.0 - 2.0 * t);
               float profile = mix(disc, 1.0 - exp(-vDisc.y * disc), vDisc.x);
               vec3 point = hit + p;
               vec3 face = normalize(vFaceGain.xyz);
               vec3 lamp = normalize(kLamp - point);
               float highlight = pow(abs(dot(face, normalize(lamp + normalize(kEye - point)))), 35.0);
               vec3 light = abs(dot(face, lamp)) * 8.0 + highlight * 75.0 * uHighlightScale * film_tint(face);
               colour += profile * spriteGain * (1.0 - exp(-0.039 * light));
             }
           }
         }

         float haloSize = vHalo.w;
         if (haloSize > 0.0) {
           vec2 uv = ((kEye + ray * ((p.z - kEye.z) / ray.z)).xy - p.xy) / haloSize + 0.5;
           if (all(greaterThanEqual(uv, vec2(0.0))) && all(lessThan(uv, vec2(1.0)))) {
             colour += vHalo.rgb * exp(-4.4 * min(length(uv * 2.0 - 1.0), 1.0));
           }
         }

         if (max(colour.r, max(colour.g, colour.b)) <= 0.0) discard;
         oColor = vec4(tone_compress(colour), 1.0);
       }`
    );

    const vao = gl.createVertexArray();
    const quadBuf = gl.createBuffer();
    const instanceBuf = gl.createBuffer();

    const cornerLoc = aloc(gl, ptProg, 'aCorner');
    const placeLoc = aloc(gl, ptProg, 'aPlace');
    const turnedLoc = aloc(gl, ptProg, 'aTurned');
    const faceGainLoc = aloc(gl, ptProg, 'aFaceGain');
    const haloLoc = aloc(gl, ptProg, 'aHalo');
    const discLoc = aloc(gl, ptProg, 'aDisc');

    const quadVerts = new Float32Array([
      -1, -1,  1, -1, -1,  1,
      -1,  1,  1, -1,  1,  1,
    ]);

    let instanceCapacity = Math.max(1, settings.count | 0);
    let instanceData = new Float32Array(instanceCapacity * 18);

    gl.bindVertexArray(vao);

    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, quadVerts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(cornerLoc);
    gl.vertexAttribPointer(cornerLoc, 2, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(cornerLoc, 0);

    const strideBytes = 18 * 4;
    gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuf);
    gl.bufferData(gl.ARRAY_BUFFER, instanceData.byteLength, gl.DYNAMIC_DRAW);

    gl.enableVertexAttribArray(placeLoc);
    gl.vertexAttribPointer(placeLoc, 4, gl.FLOAT, false, strideBytes, 0);
    gl.vertexAttribDivisor(placeLoc, 1);

    gl.enableVertexAttribArray(turnedLoc);
    gl.vertexAttribPointer(turnedLoc, 4, gl.FLOAT, false, strideBytes, 4 * 4);
    gl.vertexAttribDivisor(turnedLoc, 1);

    gl.enableVertexAttribArray(faceGainLoc);
    gl.vertexAttribPointer(faceGainLoc, 4, gl.FLOAT, false, strideBytes, 8 * 4);
    gl.vertexAttribDivisor(faceGainLoc, 1);

    gl.enableVertexAttribArray(haloLoc);
    gl.vertexAttribPointer(haloLoc, 4, gl.FLOAT, false, strideBytes, 12 * 4);
    gl.vertexAttribDivisor(haloLoc, 1);

    gl.enableVertexAttribArray(discLoc);
    gl.vertexAttribPointer(discLoc, 2, gl.FLOAT, false, strideBytes, 16 * 4);
    gl.vertexAttribDivisor(discLoc, 1);

    gl.bindVertexArray(null);

    const ptU = {
      resolution: uloc(gl, ptProg, 'uResolution'),
      exposure: uloc(gl, ptProg, 'uExposure'),
      white: uloc(gl, ptProg, 'uWhite'),
      highlightScale: uloc(gl, ptProg, 'uHighlightScale'),
    };

    const flakeSim = createFlakeSim();

    const pointerState = {
      active: false,
      x: 0.0,
      y: 0.0,
      vx: 0.0,
      vy: 0.0,
      pulse: 0.0,
      lastMoveMs: 0.0,
    };

    function isUiTarget(target) {
      return !!(target && target.closest && target.closest('input, select, button, .panel, .settings-panel'));
    }

    function toCanvasNdc(e) {
      let left = 0;
      let top = 0;
      let width = typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : canvas.width;
      let height = typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : canvas.height;
      if (canvas && typeof canvas.getBoundingClientRect === 'function') {
        const rect = canvas.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          left = rect.left;
          top = rect.top;
          width = rect.width;
          height = rect.height;
        }
      }
      width = Math.max(width, 1);
      height = Math.max(height, 1);
      return {
        x: clamp(((e.clientX - left) / width) * 2.0 - 1.0, -1.0, 1.0),
        y: clamp(1.0 - ((e.clientY - top) / height) * 2.0, -1.0, 1.0),
      };
    }

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pointermove', function (e) {
        if (isUiTarget(e.target)) {
          pointerState.active = false;
          return;
        }
        const pos = toCanvasNdc(e);
        const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (pointerState.active && pointerState.lastMoveMs > 0) {
          const dtMove = clamp((nowMs - pointerState.lastMoveMs) / 1000.0, 0.004, 0.1);
          const instVx = clamp((pos.x - pointerState.x) / dtMove, -6.0, 6.0);
          const instVy = clamp((pos.y - pointerState.y) / dtMove, -6.0, 6.0);
          pointerState.vx = pointerState.vx * 0.4 + instVx * 0.6;
          pointerState.vy = pointerState.vy * 0.4 + instVy * 0.6;
        }
        pointerState.x = pos.x;
        pointerState.y = pos.y;
        pointerState.lastMoveMs = nowMs;
        pointerState.active = true;
      }, { passive: true });

      window.addEventListener('pointerdown', function (e) {
        if (isUiTarget(e.target)) return;
        const pos = toCanvasNdc(e);
        pointerState.x = pos.x;
        pointerState.y = pos.y;
        pointerState.lastMoveMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
        pointerState.active = true;
        pointerState.pulse = 1.0;
      }, { passive: true });

      window.addEventListener('pointerleave', function () {
        pointerState.active = false;
      }, { passive: true });
    }

    function render(timeSec) {
      const desiredCount = Math.max(1, settings.count | 0);
      if (desiredCount > instanceCapacity) {
        instanceCapacity = Math.max(desiredCount, instanceCapacity * 2);
        instanceData = new Float32Array(instanceCapacity * 18);
        gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuf);
        gl.bufferData(gl.ARRAY_BUFFER, instanceData.byteLength, gl.DYNAMIC_DRAW);
      }

      const w = Math.max(canvas.width, 1);
      const h = Math.max(canvas.height, 1);
      const stepRes = flakeSim.stepAndPack(settings, timeSec, w, h, instanceData, pointerState);
      const visibleCount = stepRes.visibleCount;
      if (visibleCount <= 0) return;
      const mood = stepRes.mood;

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(ptProg);
      gl.uniform2f(ptU.resolution, w, h);
      gl.uniform1f(ptU.exposure, mood.exposure);
      gl.uniform1f(ptU.white, mood.white);
      gl.uniform1f(ptU.highlightScale, clamp(num(settings.sizeVar, 1.0), 0.0, 5.0));

      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, instanceData, 0, visibleCount * 18);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, visibleCount);
      gl.bindVertexArray(null);
    }

    return { render };
  };
})();
