import { encodeViewState } from '../deep-link.js';
import { NETWORK_SCHEMES } from '../network-schemes.js';

const pair = (zh, en) => ({ zh, en });
const atlasLink = (id) => './?atlas=aal3&region=' + id;
const both = (lobe) => [lobe + '_l', lobe + '_r'];

export const PRIMER_CHAPTERS = [
  {
    title: pair('认识大脑', 'The human brain'),
    story: pair(
      '伸手接住一只球，眼睛先追踪它，手臂随即调整方向。短短一瞬，分散在不同脑区的视觉、空间判断和运动系统已经在交换信息。',
      'Catching a ball takes more than a quick hand. As your eyes track its flight, visual and motor systems exchange information to steer your reach.',
    ),
    cue: pair(
      '从外侧看，深浅不一的沟把皮层折叠成一道道脑回。',
      'Follow the grooves between the folds of the cortex.',
    ),
    pose: [-380, 105, -205],
    highlights: [],
    shellOpacity: 25,
    link: './?atlas=aal3',
  },
  {
    title: pair('额叶', 'Frontal lobe'),
    story: pair(
      '准备过马路时，信号灯突然变红。你停下脚步，重新判断何时出发。额叶的不同区域参与维持目标、调整计划和发出运动指令。',
      'A light turns red just as you step forward. Different parts of the frontal lobe help you hold a goal in mind, change plans and guide movement.',
    ),
    cue: pair(
      '额叶在中央沟前方，最前端就在额头后面。',
      'Look in front of the central sulcus, behind the forehead.',
    ),
    pose: [-380, 56, -210],
    highlights: both('frontal'),
    shellOpacity: 19,
    link: atlasLink(5),
  },
  {
    title: pair('顶叶', 'Parietal lobe'),
    story: pair(
      '闭上眼睛，你依然能用食指碰到鼻尖。顶叶整合来自皮肤、肌肉和关节的信号，帮助你判断手在哪里、还要移动多远。',
      'Close your eyes and touch your nose. The parietal lobe combines signals from skin, muscles and joints to help locate your hand and guide its path.',
    ),
    cue: pair(
      '沿中央沟向后看，顶叶横跨两侧半球的上部。',
      'Find the upper surface behind the central sulcus.',
    ),
    pose: [-270, 265, 160],
    highlights: both('parietal'),
    shellOpacity: 18,
    link: atlasLink(63),
  },
  {
    title: pair('颞叶', 'Temporal lobe'),
    story: pair(
      '在人群中听到熟悉的声音，你认出说话的人，也听懂了那句话。颞叶外侧参与声音和语言加工，内侧的结构则参与形成记忆。',
      'In a crowd you recognise a familiar voice and understand the words. The outer temporal lobe helps process sounds and language, while medial structures help form memories.',
    ),
    cue: pair(
      '找到外侧裂，颞叶就在它的下方，靠近耳朵。',
      'Look below the lateral fissure, near the ear.',
    ),
    pose: [-450, -42, 30],
    highlights: both('temporal'),
    shellOpacity: 18,
    link: atlasLink(85),
  },
  {
    title: pair('枕叶', 'Occipital lobe'),
    story: pair(
      '读到这个字时，视觉系统先要分辨笔画的方向和边缘。枕叶后部的视觉皮层保留着视野的空间排列，并把信息传给其他区域。',
      'Reading starts with edges and lines. Visual cortex at the back of the brain retains a map of the visual field and sends information to other regions.',
    ),
    cue: pair(
      '从后方看，两侧枕叶分别接收对侧视野的信息。',
      'Each occipital lobe receives information from the opposite visual field.',
    ),
    pose: [-105, 60, 410],
    highlights: both('occipital'),
    shellOpacity: 19,
    link: atlasLink(47),
  },
  {
    title: pair('岛叶与深部结构', 'Insula & deep regions'),
    story: pair(
      '上台前，你突然感觉心跳加快。岛叶参与感知身体内部的变化，杏仁核、海马等深部结构则帮助判断此刻的意义，联系过去的经历。',
      'Before speaking on stage you notice your heart racing. The insula helps sense internal changes. Deeper structures such as the amygdala and hippocampus link events with significance and memory.',
    ),
    cue: pair(
      '岛叶藏在外侧裂深处。继续向内，可以看到更多深部结构。',
      'The insula lies deep inside the lateral fissure. Look farther inward for limbic structures.',
    ),
    pose: [-355, 110, -240],
    highlights: [...both('insula'), ...both('deep')],
    shellOpacity: 13,
    link: atlasLink(33),
  },
  {
    title: pair('小脑', 'Cerebellum'),
    story: pair(
      '拿起一个比预想中轻的杯子，你很快就会减小用力。小脑参与比较预期和实际结果，帮助修正动作，也参与一些认知任务。',
      'A cup is lighter than expected. Your grip quickly adjusts. The cerebellum helps compare predictions with outcomes, fine-tune movement and support some cognitive tasks.',
    ),
    cue: pair(
      '视线移到枕叶下方，小脑表面有细密的褶皱。',
      'Look for tightly spaced folds below the occipital lobes.',
    ),
    pose: [-185, -200, 360],
    highlights: both('cerebellum'),
    shellOpacity: 17,
    link: atlasLink(99),
  },
  {
    title: pair('读懂脑图谱', 'Reading brain maps'),
    story: pair(
      '解剖图谱按结构划分区域。功能网络把活动模式相关的区域联系起来，即使它们相距很远。MNI152 标准空间给不同的图谱提供共同的坐标。',
      'Anatomical atlases divide the brain by structure. Functional networks connect regions with related activity, even far apart. MNI152 gives these maps a common coordinate space.',
    ),
    cue: pair(
      '以毫米为单位，X 正向朝右，Y 正向朝前，Z 正向朝上。',
      'In millimetres, positive X points right, Y forward and Z upward.',
    ),
    pose: [280, 215, 370],
    highlights: [],
    axes: true,
    shellOpacity: 15,
    link: './?atlas=aal3&lens=probe&mni=-46,30,14',
  },
];

export const STAR_SELECTION_CRITERIA = [
  pair(
    '历史线索 · 有可追溯的病例、实验或成像研究。',
    'History · A documented case, experiment or imaging study.',
  ),
  pair(
    '生活联系 · 能用一个具体情境说明它参与的过程。',
    'Experience · An everyday situation shows how it helps.',
  ),
  pair(
    '空间定位 · 可在 AAL3 中指出对应结构或近似位置。',
    'Location · A matching structure or approximate landmark in AAL3.',
  ),
  pair(
    '文献证据 · NeuroStore 中有可核对的研究和概念关联。',
    'Evidence · Traceable studies and concept associations in NeuroStore.',
  ),
];

// Counts and concepts describe the full AAL3 parcel in the November 2026 snapshot.
export const STAR_REGIONS = [
  {
    id: 9,
    source_name: 'Frontal_Inf_Tri_L',
    title: pair('布洛卡区', 'Broca’s area'),
    parcel: pair('左侧额下回三角部', 'Left inferior frontal gyrus, triangular part'),
    story: pair(
      '把脑海里的想法说成一句话，你需要选词并组织语序。布洛卡区和其他语言区域一起参与这个过程。',
      'Turning an idea into a sentence involves choosing words and arranging them. Broca’s area works with a wider language network in this process.',
    ),
    milestone: pair(
      '1861 年，布洛卡报告了患者 Leborgne 的言语障碍。',
      '1861 · Broca described Leborgne’s difficulty producing speech.',
    ),
    reference: 'https://doi.org/10.1093/brain/awm042',
    concepts: pair(
      '语义加工 · 句法加工 · 语音加工',
      'Semantic processing · Syntactic processing · Phonological processing',
    ),
    mni: [-46, 29, 13],
    roi_studies: 5346,
    volume_cm3: 20.2,
    pose: [-390, 42, -180],
    highlights: ['star_broca'],
  },
  {
    id: 41,
    source_name: 'Hippocampus_L',
    title: pair('海马', 'Hippocampus'),
    parcel: pair('左侧海马', 'Left hippocampus'),
    story: pair(
      '还记得第一次见到朋友时，坐在哪张桌旁吗？海马帮助把人物、地点和时间联系成一段经历。',
      'Where were you sitting when you first met a friend? The hippocampus helps bind people, places and time into a memory of an event.',
    ),
    milestone: pair(
      '1957 年，H.M. 的病例揭示了内侧颞叶对形成新记忆的重要性。',
      '1957 · H.M.’s case linked the medial temporal lobes to forming new memories.',
    ),
    reference: 'https://pubmed.ncbi.nlm.nih.gov/10678523/',
    concepts: pair('情景记忆 · 编码 · 熟悉性', 'Episodic memory · Encoding · Familiarity'),
    mni: [-25, -22, -11],
    roi_studies: 2535,
    volume_cm3: 7.5,
    pose: [-365, 44, -245],
    highlights: ['star_hipp', 'star_hipp_r'],
  },
  {
    id: 45,
    source_name: 'Amygdala_L',
    title: pair('杏仁核', 'Amygdala'),
    parcel: pair('左侧杏仁核', 'Left amygdala'),
    story: pair(
      '身旁突然传来一声巨响，你立刻转过头。杏仁核帮助判断哪些线索值得注意，也参与学习危险和奖赏。',
      'A sudden bang makes you turn. The amygdala helps flag significant cues and contributes to learning about danger and reward.',
    ),
    milestone: pair(
      '1994 年，一项病例研究将双侧杏仁核损伤与恐惧表情识别困难联系起来。',
      '1994 · A case linked bilateral amygdala damage with difficulty recognising fearful faces.',
    ),
    reference: 'https://www.nature.com/articles/372669a0',
    concepts: pair(
      '情绪调节 · 情绪识别 · 奖赏加工',
      'Emotion regulation · Emotion recognition · Reward processing',
    ),
    mni: [-24, -2, -18],
    roi_studies: 1553,
    volume_cm3: 1.8,
    pose: [-315, -85, -260],
    highlights: ['star_amyg', 'star_amyg_r'],
  },
  {
    id: 5,
    source_name: 'Frontal_Mid_2_L',
    title: pair('背外侧前额叶', 'Dorsolateral PFC'),
    short: 'dlPFC',
    parcel: pair('左侧额中回', 'Left middle frontal gyrus'),
    story: pair(
      '把一串数字倒过来念，你需要暂时记住它们，再调整顺序。背外侧前额叶参与维持和操作这些信息。',
      'Reciting digits backwards means holding them in mind and changing their order. The dorsolateral prefrontal cortex helps manipulate this information.',
    ),
    milestone: pair(
      '早期 PET 成像研究比较了人们记住位置和物体时的前额叶活动。',
      'Early PET studies compared prefrontal activity during spatial and object memory.',
    ),
    reference: 'https://www.nationalacademies.org/read/6236/chapter/20',
    concepts: pair(
      '工作记忆 · 认知控制 · 记忆提取',
      'Working memory · Cognitive control · Memory retrieval',
    ),
    mni: [-36, 33, 30],
    roi_studies: 5372,
    volume_cm3: 36.1,
    pose: [-340, 185, -200],
    highlights: ['star_dlpfc'],
  },
  {
    id: 60,
    source_name: 'Fusiform_R',
    title: pair('梭状回面孔区', 'Fusiform face area'),
    short: 'FFA',
    parcel: pair('右侧梭状回', 'Right fusiform gyrus'),
    story: pair(
      '在人群里找朋友时，一张张脸从眼前掠过。梭状回内有一小片区域，看到面孔时通常比看到其他物体反应更强。',
      'You scan a crowd for a friend. A small part of the fusiform gyrus typically responds more strongly to faces than to other objects.',
    ),
    milestone: pair(
      '1997 年，Kanwisher 等人用功能磁共振定位了面孔选择性区域。',
      '1997 · Kanwisher and colleagues localised a face-selective area with fMRI.',
    ),
    reference: 'https://web.mit.edu/bcs/nklab/media/pdfs/KanwisherMcDermottChunJNeuro97.pdf',
    concepts: pair(
      '视觉知觉 · 物体识别 · 情景记忆',
      'Visual perception · Object recognition · Episodic memory',
    ),
    mni: [34, -40, -22],
    roi_studies: 3383,
    volume_cm3: 20.1,
    pose: [245, -345, 105],
    highlights: ['star_ffa'],
  },
  {
    id: 1,
    source_name: 'Precentral_L',
    title: pair('初级运动皮层', 'Primary motor cortex'),
    short: 'M1',
    parcel: pair('左侧中央前回', 'Left precentral gyrus'),
    story: pair(
      '试着只动一下右手食指。左半球的初级运动皮层参与控制这个动作，不同身体部位在这里有大致的排列。',
      'Move just your right index finger. Left primary motor cortex helps control that movement, with different body parts represented in a rough spatial order.',
    ),
    milestone: pair(
      '1937 年，Penfield 与 Boldrey 发表了皮层电刺激绘制的身体地图。',
      '1937 · Penfield and Boldrey mapped body parts by stimulating the cortex.',
    ),
    reference: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC7586383/',
    concepts: pair(
      '运动控制 · 语音加工 · 反应选择',
      'Motor control · Phonological processing · Response selection',
    ),
    mni: [-39, -7, 50],
    roi_studies: 5873,
    volume_cm3: 28.2,
    pose: [-330, 260, 75],
    highlights: ['star_m1'],
  },
].map((region) => ({ ...region, link: atlasLink(region.id), shellOpacity: 16 }));

export const MANUAL_LENSES = [
  {
    id: 'region',
    video: './guide-assets/demo-lens-region.mp4',
    poster: './guide-assets/demo-lens-region-poster.webp',
    mission: {
      beats: [
        {
          kind: 'action',
          at: 0.08,
          playTo: 4.95,
          focus: { x: 42.5, y: 4.6, w: 24.4, h: 5.4, shape: 'pill' },
          place: 'bottom',
          label: pair('搜索并定位脑区', 'Search for a region'),
          cta: pair('点击搜索框', 'Click search'),
          what: pair(
            '点击顶部发光的搜索框，输入「海马」定位左侧海马。',
            'Click the highlighted search bar to search for Left Hippocampus.',
          ),
          how: pair(
            '支持中英文脑区名、常用缩写与 Brodmann 编号模糊匹配。',
            'Supports Chinese/English names, common aliases, and Brodmann numbers.',
          ),
        },
        {
          kind: 'inspect',
          at: 4.95,
          focus: { x: 48, y: 50, w: 22, h: 34, shape: 'oval' },
          place: 'right',
          label: pair('观察三维透视海马', 'Inspect 3D hippocampus'),
          cta: pair('三维透视高亮', '3D translucent focus'),
          what: pair(
            '左侧海马以实色凸显，其余皮层自动切换为半透明外壳。',
            'Left Hippocampus glows solid inside a translucent cortical shell.',
          ),
          how: pair(
            '拖动可 360° 旋转，从任意角度看清深部核团在颞叶内侧的位置。',
            'Drag to orbit 360° and see its medial temporal location from any angle.',
          ),
        },
        {
          kind: 'inspect',
          at: 4.95,
          focus: { x: 13.8, y: 39.5, w: 24, h: 19, shape: 'rect' },
          place: 'right',
          label: pair('读懂 MNI 质心与功能', 'MNI centroid & functions'),
          cta: pair('实测质心与关联功能', 'Centroid & top functions'),
          what: pair(
            '展示 MNI152 中心坐标 (-25.3, -22.0, -11.4 mm) 与高频关联功能。',
            'Shows the MNI152 centroid (-25.3, -22.0, -11.4 mm) and top associated functions.',
          ),
          how: pair(
            '质心与体积由原始 NIfTI 体素直接算得，不受三维表面平滑度影响。',
            'Computed directly from source NIfTI voxels; surface smoothing never alters them.',
          ),
        },
        {
          kind: 'inspect',
          at: 4.95,
          focus: { x: 13.8, y: 60.5, w: 24, h: 19.5, shape: 'rect' },
          place: 'right',
          label: pair('查看网络覆盖与文献', 'Networks & papers'),
          cta: pair('网络覆盖与支持文献', 'Networks & evidence'),
          what: pair(
            '列出 Yeo 7 等功能网络体素覆盖占比，以及 NeuroStore 文献示例。',
            'Lists functional network voxel overlap and sample NeuroStore papers.',
          ),
          how: pair(
            '下方还可一键「+ 加上右侧」双侧对比或「复制链接」分享当前三维视角。',
            'Below, add the contralateral parcel or copy a link to share this exact 3D view.',
          ),
        },
      ],
    },
    windowPath: '3d-brain.pages.dev/?atlas=aal3&region=41',
    steps: [
      {
        at: 0,
        corner: 'bottom-right',
        label: pair('搜索并定位脑区', 'Find a region'),
        what: pair(
          '在 AAL3、Harvard-Oxford 等图谱中搜索中英文名或缩写。',
          'Search AAL3 or Harvard-Oxford by Chinese or English name, or abbreviation.',
        ),
        how: pair(
          '点选搜索结果或列表中的脑区，三维模型就会高亮对应分区。',
          'Pick a result or list entry to highlight its parcel in 3D.',
        ),
      },
      {
        at: 2.5,
        corner: 'bottom-right',
        label: pair('实测质心与功能关联', 'Centroid, volume and functions'),
        what: pair(
          '脑区信息卡列出 MNI 质心、体积和相关功能。',
          'The region card shows its MNI centroid, volume and associated functions.',
        ),
        how: pair(
          '质心和体积由原始 NIfTI 体素计算。平滑三维表面不会改变它们。',
          'Both measurements use source NIfTI voxels. Surface smoothing leaves them intact.',
        ),
      },
      {
        at: 5.2,
        corner: 'bottom-left',
        label: pair('三向 T1w 解剖切片', 'Three T1w slice views'),
        what: pair(
          '右侧的轴向、冠状和矢状切片同步定位到所选脑区。',
          'Axial, coronal and sagittal slices on the right follow your selection.',
        ),
        how: pair(
          '将分区叠在 MNI152 T1 加权结构像上，可对照灰质和白质核对边界。',
          'The parcel overlays the MNI152 T1-weighted scan to show gray and white matter.',
        ),
      },
    ],
    title: pair('从脑区开始', 'Regions'),
    heading: pair('找到左侧海马', 'Find the hippocampus'),
    story: pair(
      '在默认设置下搜索「海马」并点选左侧海马，逐一读懂三维透视高亮、MNI 质心、高频功能与网络文献信息。',
      'Search AAL3 for the left hippocampus in default view, then step through 3D translucent ' +
        'focus, MNI centroid, functions and literature coverage.',
    ),
    example: pair('左侧海马', 'Left hippocampus'),
    link: atlasLink(41),
    model: STAR_REGIONS[1],
  },
  {
    id: 'network',
    video: './guide-assets/demo-lens-network.mp4',
    poster: './guide-assets/demo-lens-network-poster.webp',
    mission: {
      beats: [
        {
          kind: 'action',
          at: 0.08,
          playTo: 4.95,
          focus: { x: 45.2, y: 94.5, w: 9.4, h: 5.4, shape: 'pill' },
          place: 'top',
          label: pair('进入功能网络模式', 'Enter Networks mode'),
          cta: pair('点击「从网络开始」', 'Click "Networks"'),
          what: pair(
            '点击底部发光的「从网络开始」，切换到大尺度功能网络视角。',
            'Click "Networks" at the bottom to explore large-scale functional networks.',
          ),
          how: pair(
            '系统将载入 DU15NET（2024）等主流网络参考并高亮语言网络。',
            'Loads references like DU15NET (2024) and highlights the Language network.',
          ),
        },
        {
          kind: 'inspect',
          at: 4.95,
          focus: { x: 50, y: 85.2, w: 48.5, h: 10.2, shape: 'rect' },
          place: 'top',
          label: pair('切换 8 套网络参考', 'Switch 8 references'),
          cta: pair('8 套网络参考与标签栏', '8 references & network bar'),
          what: pair(
            '左侧下拉可在 Yeo 7/17、DU15NET、CAB-NP 12 等 8 套方案间切换，右侧按网络点亮全脑。',
            'Switch among 8 MNI152 references on the left and click any network pill on ' +
              'the right.',
          ),
          how: pair(
            '皮层颜色越深，表示该解剖脑区与所选网络的空间体素重叠比例越高。',
            'Deeper shading marks a higher voxel overlap between the parcel and the ' +
              'active network.',
          ),
        },
        {
          kind: 'action',
          at: 4.95,
          playTo: 7.65,
          focus: { x: 44.5, y: 60, w: 10.5, h: 14.5, shape: 'oval' },
          place: 'right',
          label: pair('点选亮蓝语言核心区', 'Click the Language parcel'),
          cta: pair('点击高亮脑区', 'Click the lit parcel'),
          what: pair(
            '点击大脑上这个亮蓝色的左侧额下回三角部（布洛卡区核心）。',
            'Click this bright blue Left IFG pars triangularis (Broca core) on the cortex.',
          ),
          how: pair(
            '点选任意着色脑区即可展开它的完整跨网络覆盖拆解。',
            'Clicking any shaded parcel opens its complete multi-network breakdown.',
          ),
        },
        {
          kind: 'inspect',
          at: 7.65,
          focus: { x: 13.8, y: 51, w: 24, h: 23, shape: 'rect' },
          place: 'right',
          label: pair('读懂多网络体素占比', 'Read network coverage'),
          cta: pair('多网络覆盖占比', 'Multi-network breakdown'),
          what: pair(
            '该脑区跨多个网络：语言网络占 39.4%，额顶控制 A 占 29.5%。',
            'This parcel spans multiple networks: 39.4% Language and 29.5% FPN-A.',
          ),
          how: pair(
            '逐体素中心采样计算，未落入任何网络的体素仍计入分母，总和可能低于 100%。',
            'Sampled per voxel center; uncovered voxels stay in the denominator so totals ' +
              'can sit below 100%.',
          ),
        },
      ],
    },
    windowPath: '3d-brain.pages.dev/?lens=network',
    steps: [
      {
        at: 0,
        corner: 'top-right',
        label: pair('切换 8 套主流网络参考', 'Switch among 8 references'),
        what: pair(
          '可选 Yeo 7/17、DU15NET（2024）、CAB-NP 12、Kong 17、Gordon 17 等。',
          'Options include Yeo 7/17, DU15NET (2024), CAB-NP 12, Kong 17 and Gordon 17.',
        ),
        how: pair(
          '在同一 MNI152 空间切换参考方案，比较各套网络的边界。',
          'Switch references in MNI152 space to compare network boundaries.',
        ),
      },
      {
        at: 2.5,
        corner: 'top-right',
        label: pair('点亮大尺度功能网络', 'Highlight a functional network'),
        what: pair(
          '选中默认网络或语言网络，可同时点亮相隔较远的皮层区域。',
          'Selecting a default or language network highlights distant cortical areas.',
        ),
        how: pair(
          '参考方案将功能活动模式相近的区域归入同一网络。',
          'The reference groups regions with similar activity patterns into one network.',
        ),
      },
      {
        at: 5.2,
        corner: 'top-right',
        label: pair('查看脑区网络覆盖占比', 'Check network coverage'),
        what: pair(
          '点选高亮脑区，查看各网络覆盖了这个脑区的多少体素。',
          'Select a region to see the share of its voxels covered by each network.',
        ),
        how: pair(
          '逐个采样原始体素中心。未覆盖的体素仍计入分母，占比之和可能低于 100%。',
          'Each voxel center is sampled. Uncovered voxels count toward the total, ' +
            'so shares can sum to less than 100%.',
        ),
      },
    ],
    title: pair('从网络开始', 'Networks'),
    heading: pair('切换网络参考', 'Compare networks'),
    story: pair(
      '进入网络模式，选择一套参考方案，再点选网络查看覆盖范围。切换方案后，同一脑区的归属可能改变。',
      'Choose a reference and inspect a network. Switch references to see how the ' +
        'same region’s assignment changes.',
    ),
    schemes: NETWORK_SCHEMES,
    link: './?atlas=aal3&lens=network',
  },
  {
    id: 'probe',
    video: './guide-assets/demo-lens-probe.mp4',
    poster: './guide-assets/demo-lens-probe-poster.webp',
    mission: {
      beats: [
        {
          kind: 'action',
          at: 0.08,
          playTo: 4.95,
          focus: { x: 54.8, y: 94.5, w: 9.4, h: 5.4, shape: 'pill' },
          place: 'top',
          label: pair('输入 MNI152 坐标', 'Enter MNI coordinate'),
          cta: pair('点击「从坐标点开始」', 'Click "Coordinates"'),
          what: pair(
            '点击底部发光的「从坐标点开始」，粘贴 (-25, -22, -11) 毫米坐标。',
            'Click "Coordinates" at the bottom to probe (-25, -22, -11) mm.',
          ),
          how: pair(
            '支持逗号、空格或括号分隔，按图谱原始仿射矩阵精确反算体素。',
            'Accepts commas, spaces, or parentheses and samples via each atlas’s exact ' +
              'inverse affine.',
          ),
        },
        {
          kind: 'inspect',
          at: 4.95,
          focus: { x: 50, y: 50, w: 16, h: 24, shape: 'oval' },
          place: 'right',
          label: pair('确认三维坐标落点', 'Inspect 3D coordinate pin'),
          cta: pair('三维空间定位针', '3D coordinate pin'),
          what: pair(
            '圆环精确停驻在输入毫米点上，同时亮起所属左侧海马三维轮廓。',
            'The 3D marker pins the exact MNI point and highlights its enclosing Left ' +
              'Hippocampus.',
          ),
          how: pair(
            '越界或背景点绝不会被强行吸附到邻近脑区，避免误标。',
            'Out-of-mask or background coordinates are never snapped to nearby parcels.',
          ),
        },
        {
          kind: 'inspect',
          at: 4.95,
          focus: { x: 13.8, y: 43, w: 24.2, h: 56, shape: 'rect' },
          place: 'right',
          label: pair('跨 10 套图谱同点对照', '10-atlas lookup table'),
          cta: pair('10 套图谱同点对照', '10-atlas comparison'),
          what: pair(
            'AAL3 与 Harvard-Oxford 均标为「左侧海马」，纯皮层图谱如 Schaefer 如实显示无标签。',
            'AAL3 & Harvard-Oxford report Left Hippocampus while cortical-only Schaefer ' +
              'honestly shows no label.',
          ),
          how: pair(
            '所有图谱独立采样同一点，一眼区分皮层图谱与含皮层下核团图谱的覆盖边界。',
            'Every atlas samples independently so cortical-only coverage gaps stand out ' +
              'immediately.',
          ),
        },
        {
          kind: 'inspect',
          at: 4.95,
          focus: { x: 13.8, y: 80.5, w: 24.2, h: 16, shape: 'rect' },
          place: 'right',
          label: pair('切到完整脑区档案', 'Jump to full parcel'),
          cta: pair('一键进入脑区档案', 'Jump to full region'),
          what: pair(
            '确认归属后点「切到完整脑区」，即可查看完整功能关联与支持文献。',
            'Switch straight from a single coordinate probe into the full region profile ' +
              'and literature evidence.',
          ),
          how: pair(
            '也可点顶部「复制链接」，把这枚 MNI 坐标保存为可分享的直达网址。',
            'Or copy the URL to bookmark or share this exact MNI coordinate.',
          ),
        },
      ],
    },
    windowPath: '3d-brain.pages.dev/?lens=probe',
    steps: [
      {
        at: 0,
        corner: 'bottom-right',
        label: pair('输入 MNI152 毫米坐标', 'Enter MNI152 coordinates'),
        what: pair(
          '粘贴 X、Y、Z 毫米坐标，可带括号，用逗号或空格分隔。',
          'Paste X, Y, Z in mm. Commas, spaces and parentheses are accepted.',
        ),
        how: pair(
          '探针按图谱的仿射矩阵反算体素位置，越界点不会被移到边缘。',
          'The inverse atlas affine locates the voxel. Outside points stay out of bounds.',
        ),
      },
      {
        at: 2.5,
        corner: 'bottom-right',
        label: pair('跨图谱对照同一点', 'Compare labels across atlases'),
        what: pair(
          '对照 AAL3、Brainnetome 246、Harvard-Oxford 等图谱给出的名称。',
          'Compare labels from AAL3, Brainnetome 246, Harvard-Oxford and other atlases.',
        ),
        how: pair(
          '各图谱在同一坐标独立采样。标注不同时，可再看切片核对附近边界。',
          'Each atlas samples the same point. If labels differ, inspect nearby boundaries.',
        ),
      },
      {
        at: 5.2,
        corner: 'bottom-left',
        label: pair('在三向切片上定位', 'Locate the point on three slices'),
        what: pair(
          '三维定位针和三向 T1w 切片的十字线指向同一坐标。',
          'The 3D pin and crosshairs on all three T1w slices mark the same point.',
        ),
        how: pair(
          '对照结构像，检查文献坐标与皮层灰质、深部核团和白质的位置关系。',
          'Use the anatomy to check the point against cortex, deep nuclei and white matter.',
        ),
      },
    ],
    title: pair('从坐标点开始', 'Coordinates'),
    heading: pair('同一点，不同标注', 'One point, many labels'),
    story: pair(
      '在默认设置下把论文 MNI152 坐标粘贴进坐标探针，一步定位三维落点并横向对照 10 套图谱的标注差异。',
      'Paste an MNI152 coordinate from a paper in default view to pin it in 3D and compare ' +
        'labels across 10 atlases side by side.',
    ),
    examples: [
      {
        mni: [-46, 30, 14],
        id: 9,
        brainnetome: 31,
        label: pair('左侧额下回 · 额下沟', 'Left inferior frontal sulcus'),
      },
      {
        mni: [-26, -22, -12],
        id: 41,
        brainnetome: 215,
        label: pair('左侧吻侧海马', 'Left rostral hippocampus'),
      },
      {
        mni: [34, -40, -22],
        id: 60,
        brainnetome: 108,
        label: pair('右侧梭状回 · 外腹侧37区', 'Right fusiform gyrus · 37lv'),
      },
    ].map((point) => ({
      ...point,
      aal3: STAR_REGIONS.find((region) => region.id === point.id).parcel,
      link: './?atlas=aal3&lens=probe&mni=' + point.mni.join(','),
    })),
    link: './?atlas=aal3&lens=probe&mni=-25,-22,-11',
  },
  {
    id: 'function',
    video: './guide-assets/demo-lens-function.mp4',
    poster: './guide-assets/demo-lens-function-poster.webp',
    mission: {
      beats: [
        {
          kind: 'action',
          at: 0.08,
          playTo: 4.95,
          focus: { x: 64.5, y: 94.5, w: 9.4, h: 5.4, shape: 'pill' },
          place: 'top',
          label: pair('按认知概念检索全脑', 'Search by concept'),
          cta: pair('点击「从功能开始」', 'Click "Functions"'),
          what: pair(
            '点击底部发光的「从功能开始」，按「工作记忆」检索全脑文献关联。',
            'Click "Functions" at the bottom to search brain-wide Working Memory associations.',
          ),
          how: pair(
            '基于 NeuroStore 2026-11 收录的 17,977 项人脑影像研究预先计算。',
            'Precomputed across 17,977 human neuroimaging studies in NeuroStore 2026-11.',
          ),
        },
        {
          kind: 'inspect',
          at: 4.95,
          focus: { x: 9.8, y: 89.5, w: 16.8, h: 13.5, shape: 'rect' },
          place: 'top',
          label: pair('读懂 signed z 文献图例', 'Read signed z legend'),
          cta: pair('signed z ≠ 激活概率', 'signed z ≠ probability'),
          what: pair(
            '橙色越深代表该脑区与「工作记忆」在文献中的正向统计关联越强（已 FDR 校正）。',
            'Warmer orange marks stronger positive literature association after FDR correction.',
          ),
          how: pair(
            '衡量的是文献共现强度，不能据此直接推断激活幅度或因果关系。',
            'Measures literature co-occurrence—not activation amplitude or causality.',
          ),
        },
        {
          kind: 'action',
          at: 4.95,
          playTo: 7.65,
          focus: { x: 86.8, y: 27.4, w: 21.5, h: 4.6, shape: 'pill' },
          place: 'left',
          label: pair('点选排名第 1 脑区', 'Pick #1 ranked parcel'),
          cta: pair('点击「右侧额中回」', 'Click #1 Right MFG'),
          what: pair(
            '点击右侧榜单第 1 名「右侧额中回 (12.65)」，展开完整统计检验细节。',
            'Click #1 "Right middle frontal gyrus (12.65)" to open full statistical details.',
          ),
          how: pair(
            '右侧抽屉自动筛出通过多重比较校正的 22 个显著脑区并按 z 值降序排列。',
            'Lists all 22 FDR-significant parcels sorted from highest to lowest signed z.',
          ),
        },
        {
          kind: 'inspect',
          at: 7.65,
          focus: { x: 13.8, y: 48, w: 24, h: 34, shape: 'rect' },
          place: 'right',
          label: pair('核对双重 q 值与四格表', 'Check q-values & 2×2 table'),
          cta: pair('透明统计与 2×2 四格表', 'Dual q-values & 2×2 table'),
          what: pair(
            '同时给出 signed z (12.65)、卡方 q (4.46e-35)、Fisher q (3.51e-33) 及 666 vs 11,351 原始研究数四格表。',
            'Reports signed z (12.65), Chi-square q (4.46e-35), Fisher q (3.51e-33), and ' +
              'the raw 2×2 study counts.',
          ),
          how: pair(
            '完整公开检验频数与原始论文入口，方便写综述或核对证据来源。',
            'Exposes the exact contingency table and source studies behind every score.',
          ),
        },
      ],
    },
    windowPath: '3d-brain.pages.dev/?lens=function',
    steps: [
      {
        at: 0,
        corner: 'top-right',
        label: pair('按认知概念检索全脑', 'Search by cognitive concept'),
        what: pair(
          '搜索工作记忆、运动控制或情景记忆等认知概念。',
          'Search for working memory, motor control or episodic memory.',
        ),
        how: pair(
          '索引基于 NeuroStore 2026-11 收录的 17,977 项人脑影像研究预先计算。',
          'The index uses 17,977 human brain imaging studies from NeuroStore 2026-11.',
        ),
      },
      {
        at: 2.5,
        corner: 'bottom-left',
        label: pair('读懂 signed z 文献关联热图', 'Read the signed z heatmap'),
        what: pair(
          '热图用颜色深浅表示通过多重比较校正的正关联强度。',
          'Color shows positive associations that pass multiple-testing correction.',
        ),
        how: pair(
          'signed z 衡量概念与脑区在文献中的共现，不能据此推断激活幅度或因果关系。',
          'Signed z measures co-occurrence in papers. It cannot establish activation ' +
            'magnitude or causality.',
        ),
      },
      {
        at: 5.2,
        corner: 'bottom-right',
        label: pair('追溯支持文献', 'Trace the supporting studies'),
        what: pair(
          '点击高亮脑区，查看研究数、z 值和支持文献示例。',
          'Select a region to see the study count, z score and example papers.',
        ),
        how: pair(
          '打开原始研究记录，核对论文中使用的任务和报告的坐标。',
          'Open the source records to check the tasks and coordinates in each paper.',
        ),
      },
    ],
    title: pair('从功能开始', 'Functions'),
    heading: pair('读懂文献热图', 'Read the heatmap'),
    story: pair(
      '在功能模式中搜索「工作记忆」，看看哪些脑区经常和它一起出现在文献中。点选高亮脑区，追溯原始研究。',
      'Search for working memory to see which regions often appear with it in papers. ' +
        'Select a highlighted region to trace the evidence.',
    ),
    example: pair('工作记忆 · 右侧额中回', 'Working memory · Right middle frontal gyrus'),
    model: { id: 6 },
    signedZ: 12.65,
    link:
      './?atlas=aal3&lens=function&vstate=' +
      encodeViewState({ functionId: 'trm_4a3fd79d0b5a7' }).encoded,
  },
  {
    id: 'topbar',
    group: 'toolbar',
    video: './guide-assets/demo-lens-region.mp4',
    poster: './guide-assets/demo-lens-region-poster.webp',
    windowPath: '3d-brain.pages.dev/?atlas=aal3&region=41',
    title: pair('顶栏功能区', 'Top bar'),
    heading: pair('认识顶栏功能区', 'Explore the top bar'),
    story: pair(
      '单独带你走一遍顶部工具栏：切换标准图谱、全局搜索、下载插件，再亲手点开「显示设置」调出三向 T1w 切片并了解导入导出。',
      'Walk through the top toolbar separately: switch atlases, search globally, grab ' +
        'downloads, open Display Settings for 3-plane T1w slices, and import or export data.',
    ),
    link: atlasLink(41),
    steps: [
      {
        at: 0,
        corner: 'bottom-right',
        label: pair('切换图谱与搜索', 'Atlas and search'),
        what: pair('顶栏左侧可切换图谱。', 'Choose an atlas on the left of the top bar.'),
        how: pair('在搜索框输入脑区名或 MNI 坐标。', 'Search by region name or MNI coordinate.'),
      },
      {
        at: 2.5,
        corner: 'bottom-right',
        label: pair('下载与导入导出', 'Downloads, import and export'),
        what: pair('从下载菜单获取 Zotero 插件。', 'Find the Zotero plugin under Downloads.'),
        how: pair(
          '右侧还可导出图片或导入本地图谱。',
          'Use the controls on the right to export images or import a local atlas.',
        ),
      },
      {
        at: 5.2,
        corner: 'bottom-left',
        label: pair('打开显示设置', 'Open Display Settings'),
        what: pair('打开显示设置，启用三向切片。', 'Enable three slices in Display Settings.'),
        how: pair(
          '在 T1w 底图上核对海马的位置。',
          'Check the location of the hippocampus against the T1w scan.',
        ),
      },
    ],
    mission: {
      beats: [
        {
          kind: 'inspect',
          at: 4.95,
          focus: { x: 19.5, y: 4.6, w: 18.2, h: 5.4, shape: 'pill' },
          place: 'bottom',
          label: pair('切换图谱与浏览目录', 'Switch atlas & catalog'),
          cta: pair('图谱切换与目录', 'Atlas switcher & catalog'),
          what: pair(
            '一键切换 9 套 MNI152 人脑灰质图谱与 HCP-1065 白质纤维束（46 束），或在目录中按脑叶浏览。',
            'Switch among 9 MNI152 human gray-matter atlases and HCP-1065 white-matter ' +
              'tracts (46 bundles), or browse by lobe.',
          ),
          how: pair(
            '切换图谱时会自动保留当前坐标或视角习惯，方便跨图谱对照。',
            'Makes comparing parcellation schemes across the same brain space effortless.',
          ),
        },
        {
          kind: 'inspect',
          at: 4.95,
          focus: { x: 42.5, y: 4.6, w: 24.4, h: 5.4, shape: 'pill' },
          place: 'bottom',
          label: pair('全局搜索脑区或坐标', 'Global search'),
          cta: pair('全局统一搜索', 'Unified search'),
          what: pair(
            '按 / 或 Ctrl / ⌘ + K 随时呼出，同时支持脑区名称、缩写、编号和直接粘贴 MNI 坐标。',
            'Press / or Ctrl / ⌘ + K anytime to search region names, aliases, IDs, or ' +
              'pasted MNI coordinates.',
          ),
          how: pair(
            '无论当前处于哪种探索模式，搜索都能直接定位目标。',
            'Works across every exploration mode without switching panels first.',
          ),
        },
        {
          kind: 'inspect',
          at: 4.95,
          focus: { x: 65.4, y: 4.6, w: 5.6, h: 5.4, shape: 'pill' },
          place: 'bottom-left',
          label: pair('下载插件与桌面端', 'Downloads & companion'),
          cta: pair('插件与离线安装', 'Plugin & desktop app'),
          what: pair(
            '在此获取 Zotero 7+ 伴侣插件（读论文划词定位 3D 脑区）以及桌面端 PWA 安装指引。',
            'Download the Zotero 7+ companion plugin for PDF lookup or install the web ' +
              'app as a desktop PWA.',
          ),
          how: pair(
            '也支持获取离线数据包，在无网课堂或实验室电脑直接打开使用。',
            'Supports offline installation so you can use it smoothly in classes or labs.',
          ),
        },
        {
          kind: 'action',
          at: 4.95,
          playTo: 7.65,
          focus: { x: 74.8, y: 4.6, w: 7, h: 5.4, shape: 'pill' },
          place: 'bottom-left',
          label: pair('点开「显示设置」开切片', 'Open Display Settings'),
          cta: pair('点击「显示设置」', 'Click Display Settings'),
          what: pair(
            '点击发光的「显示设置」，开启三向 T1w 切片并控制拆解、外壳透明、平滑与配色。',
            'Click Display Settings to enable 3-plane T1w slices and adjust explode, ' +
              'shell opacity, smoothing, and colors.',
          ),
          how: pair(
            '亲手点一下看看右侧三向解剖切片展开的效果；上方「显示设置实验台」还可亲自拖滑块试玩。',
            'Click to see the 3-plane slices open, or try live sliders in the Display ' +
              'Studio view above.',
          ),
        },
        {
          kind: 'inspect',
          at: 7.65,
          focus: { x: 86.8, y: 46.8, w: 23.6, h: 73.6, shape: 'rect' },
          place: 'left',
          label: pair('核对三向 T1w 解剖切片', 'Verify 3-plane T1w slices'),
          cta: pair('三向 T1w 解剖切片', '3-plane T1w slices'),
          what: pair(
            '轴向 (z)、冠状 (y)、矢状 (x) 切片同步锁在海马体素上，顶部可随时切换 T1w 黑色 MRI 底图。',
            'Axial (z), coronal (y), and sagittal (x) slices lock onto the parcel with a ' +
              'one-click T1w MRI underlay toggle.',
          ),
          how: pair(
            '配图前对照灰白质结构核对边界，拖动滑块可逐毫米切层观察。',
            'Drag sliders millimeter by millimeter to verify gray/white matter alignment ' +
              'before exporting figures.',
          ),
        },
        {
          kind: 'inspect',
          at: 7.65,
          focus: { x: 83.7, y: 4.6, w: 10.8, h: 5.4, shape: 'pill' },
          place: 'bottom-left',
          label: pair('导出高清图与本地导入', 'Export & local import'),
          cta: pair('导出与本地导入图谱', 'Export & local import'),
          what: pair(
            '「导出」支持透明底 PNG、OBJ 三维模型与 CSV；「导入图谱」可在浏览器本地打开 NIfTI / GIfTI / CIFTI。',
            'Export saves transparent PNG, OBJ, or CSV; Import opens local NIfTI, GIfTI, ' +
              'or CIFTI files in your browser.',
          ),
          how: pair(
            '本地导入文件完全在浏览器内存中解析，绝不上传至任何服务器。',
            'Local files are parsed purely in browser memory and are never uploaded.',
          ),
        },
      ],
    },
  },
];

export const MANUAL_ADVANCED_TOOLS = [
  {
    title: pair('白质纤维束', 'White matter'),
    story: pair(
      '选择 HCP-1065，浏览 46 条白质纤维束。选中一条，旋转查看走向。',
      'Choose HCP-1065 and select one of 46 white-matter tracts. Drag to follow its course.',
    ),
  },
  {
    title: pair('本地导入与导出', 'Local files'),
    story: pair(
      '导入 NIfTI、GIfTI、CIFTI 或 .brainatlas.zip，文件由浏览器本地读取，无需上传。按当前模式导出 OBJ 模型、PNG 图片、CSV 表格或图谱包。',
      'Open NIfTI, GIfTI, CIFTI or .brainatlas.zip locally without uploading files. Depending on the mode, export OBJ, PNG, CSV or an atlas bundle.',
    ),
  },
  {
    title: pair('Zotero 7+ 伴侣插件', 'Zotero 7+ companion'),
    story: pair(
      '在 Zotero 插件管理器中从文件安装 XPI，阅读论文时选取 MNI 坐标，在 3D_brain 中定位。',
      'Install the XPI from file in Zotero’s plugin manager. Select MNI coordinates while reading a paper and locate them in 3D_brain.',
    ),
  },
  {
    title: pair('安装到设备 · PWA', 'Install the web app · PWA'),
    story: pair(
      '在支持安装的浏览器中打开主站，从浏览器菜单选择安装应用或添加到主屏幕。',
      'Open the main site in a supported browser. Choose Install app or Add to Home Screen from its menu.',
    ),
  },
  {
    title: pair('鼠标与快捷键', 'Navigation & shortcuts'),
    story: pair(
      '拖动旋转，滚轮缩放，单击选择。按 / 或 Ctrl / ⌘ + K 打开搜索，按 Esc 关闭。',
      'Drag to rotate, scroll to zoom and click to select. Press / or Ctrl / ⌘ + K to search. Press Esc to close.',
    ),
  },
];

export const MANUAL_COMPARISONS = [
  {
    title: pair('T1w 黑色 MRI 底图', 'T1w MRI backdrop'),
    files: ['cmp-t1w-off.webp', 'cmp-t1w-on.webp'],
    // The slices occupy the rightmost quarter of the full application capture.
    split: 85,
    before: pair('仅分区', 'Parcels'),
    after: pair('T1w 底图', 'T1w underlay'),
    caption: pair(
      '打开 T1 加权磁共振底图，可以对照灰度解剖细节辨认分区边界。',
      'The T1-weighted MRI underlay places parcel boundaries against anatomical detail.',
    ),
  },
  {
    title: pair('磨砂壳 vs X-Ray', 'Frosted vs X-Ray'),
    files: ['cmp-shell-frosted.webp', 'cmp-shell-xray.webp'],
    before: pair('磨砂壳', 'Frosted'),
    after: pair('X-Ray', 'X-Ray'),
    caption: pair(
      '磨砂壳保留表面起伏，X-Ray 减弱遮挡，便于观察深部结构。',
      'Frosted glass shows surface relief. X-Ray reveals structures beneath the folds.',
    ),
  },
  {
    title: pair('smoothVox 0 vs 3', 'smoothVox 0 vs 3'),
    files: ['cmp-smooth-0.webp', 'cmp-smooth-3.webp'],
    before: pair('无平滑 · 0', 'Original · 0'),
    after: pair('平滑 · 3', 'Smoothed · 3'),
    caption: pair(
      '体素平滑只改变显示网格的轮廓。原始标签、体素数量和体积保持不变。',
      'Smoothing changes the displayed surface only. Source labels, voxel counts and volumes stay unchanged.',
    ),
  },
];

export const DISPLAY_DEFAULTS = {
  explode: 0,
  hemisphereMode: 'both',
  hemisphereSplit: 0,
  shellOpacity: 20,
  shellStyle: 'frosted',
  clipX: 100,
  colorStyle: 'ivory',
  accentColor: '',
  wireframe: false,
};

export const DISPLAY_PRESETS = [
  {
    note: 'explode',
    title: pair('全脑拆解', 'Explode'),
    settings: { explode: 82, colorStyle: 'soft' },
  },
  {
    note: 'hemisphereSplit',
    title: pair('双半球分离', 'Split hemispheres'),
    settings: { hemisphereSplit: 85 },
  },
  {
    note: 'shellStyle',
    title: pair('深部透视', 'Deep view'),
    settings: { shellStyle: 'xray', shellOpacity: 10 },
  },
  {
    note: 'clipX',
    title: pair('X 轴剖面', 'X section'),
    settings: { clipX: 52, colorStyle: 'atlas' },
  },
];

export const DISPLAY_CONTROL_NOTES = {
  default: pair(
    '拖动脑叶模型旋转视角，或选一组预设观察内部结构。',
    'Drag the lobes to rotate the view or try a preset to look inside.',
  ),
  explode: pair(
    '沿各脑叶的中心方向移开模型，露出相邻脑叶的接触面。',
    'Moving lobes outward reveals the surfaces where they meet.',
  ),
  hemisphereSplit: pair(
    '将左右半球向两侧平移，留出观察内侧面的空间。',
    'Moving the hemispheres apart exposes their medial surfaces.',
  ),
  shellOpacity: pair(
    '数值越小，外壳越透明，越容易看清下面的脑叶。',
    'Lower opacity makes the shell clearer and reveals the lobes beneath.',
  ),
  clipX: pair(
    '沿左右方向移动裁切面，暂时隐藏一侧，露出内部结构。',
    'Slide the cut plane left or right to hide one side and reveal the interior.',
  ),
  hemisphereMode: pair(
    '单独显示一个半球，转到内侧观察被另一侧遮挡的结构。',
    'Show one hemisphere and rotate it to inspect the hidden medial surface.',
  ),
  shellStyle: pair(
    '磨砂保留表面起伏。透视淡化外层脑叶，突出岛叶和深部结构。',
    'Frosted shows folds. X-Ray fades outer lobes to reveal the insula and deep structures.',
  ),
  colorStyle: pair(
    '高亮使用统一颜色。柔和与分区用不同色差区分相邻脑叶。',
    'Accent uses one color. Soft and Atlas increase contrast between adjacent lobes.',
  ),
  accentColor: pair(
    '主题色改变高亮和柔和配色。分区模式保留各脑叶的固定颜色。',
    'This color affects Accent and Soft. Atlas keeps its fixed lobe colors.',
  ),
  wireframe: pair(
    '线框显示构成三维表面的三角形。关掉线框可恢复实心外观。',
    'Wireframe reveals the surface triangles. Turn it off to restore solid faces.',
  ),
};

export const DISPLAY_CONTROLS = [
  { id: 'explode', title: pair('脑区拆解', 'Explode'), min: 0, max: 100 },
  { id: 'hemisphereSplit', title: pair('半球间距', 'Gap'), min: 0, max: 120, unit: ' mm' },
  { id: 'shellOpacity', title: pair('外壳透视', 'Shell opacity'), min: 5, max: 50 },
  { id: 'clipX', title: pair('左右裁切', 'X clip'), min: 0, max: 100 },
  {
    id: 'hemisphereMode',
    title: pair('左右半球', 'Hemispheres'),
    options: { both: pair('双侧', 'Both'), left: pair('左', 'Left'), right: pair('右', 'Right') },
  },
  {
    id: 'shellStyle',
    title: pair('外壳样式', 'Shell'),
    options: { frosted: pair('磨砂', 'Frosted'), xray: pair('透视', 'X-Ray') },
  },
  {
    id: 'colorStyle',
    title: pair('配色', 'Palette'),
    options: {
      ivory: pair('高亮', 'Accent'),
      soft: pair('柔和', 'Soft'),
      atlas: pair('分区', 'Atlas'),
    },
  },
  { id: 'accentColor', title: pair('主题色', 'Accent'), type: 'color' },
  { id: 'wireframe', title: pair('线框', 'Wire'), type: 'checkbox' },
];
