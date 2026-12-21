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
      stages: [
        {
          at: 0.08,
          prompt: pair(
            '点击顶部搜索框，输入「海马」定位左侧海马',
            'Click global search to locate the Left Hippocampus',
          ),
          hotspot: {
            x: 42.5,
            y: 4.6,
            w: 24,
            h: 5.4,
            pillPlace: 'bottom',
            cta: pair('点这里搜索', 'Click to search'),
          },
          tags: [],
        },
        {
          at: 4.95,
          prompt: pair(
            '点开「显示设置」打开三向 T1w 切片，核对灰白质边界',
            'Open Display Settings to reveal 3-plane T1w slices',
          ),
          hotspot: {
            x: 74.5,
            y: 4.6,
            w: 7.4,
            h: 5.4,
            pillPlace: 'bottom-left',
            cta: pair('下一步：开切片', 'Next: Slices'),
          },
          tags: [
            {
              id: 'region-3d-focus',
              x: 50,
              y: 48,
              place: 'right',
              defaultOpen: true,
              short: pair('三维透视高亮', '3D translucent focus'),
              what: pair(
                '左侧海马以实色高亮，其余皮层自动切换为半透明外壳。',
                'Left Hippocampus glows solid inside a translucent cortical shell.',
              ),
              how: pair(
                '点击左侧卡片「透视周围」即可切换，便于从任意角度看清深部核团。',
                'Toggle "Translucent shell" in the left card to inspect deep structures from ' +
                  'any angle.',
              ),
            },
            {
              id: 'region-centroid',
              x: 25,
              y: 39,
              place: 'right',
              short: pair('实测 MNI 质心', 'Voxel MNI centroid'),
              what: pair(
                '列出 MNI152 中心坐标 (-25.3, -22.0, -11.4 mm) 与高频关联功能。',
                'Shows the MNI152 centroid (-25.3, -22.0, -11.4 mm) and top associated functions.',
              ),
              how: pair(
                '质心与体积由原始 NIfTI 体素直接计算，不受三维网格平滑设置影响。',
                'Computed directly from source NIfTI voxels; surface smoothing never alters ' +
                  'these values.',
              ),
            },
            {
              id: 'region-networks',
              x: 25,
              y: 63,
              place: 'right',
              short: pair('网络覆盖与文献', 'Networks & papers'),
              what: pair(
                '显示 Yeo 7 等功能网络体素覆盖占比，以及 NeuroStore 支持文献示例。',
                'Lists functional network voxel overlap and sample NeuroStore papers.',
              ),
              how: pair(
                '逐体素采样网络标签，未覆盖体素仍计入分母，点「完整数据」可展开全部统计。',
                'Samples every voxel center; uncovered voxels remain in the denominator.',
              ),
            },
          ],
        },
        {
          at: 7.65,
          complete: true,
          prompt: pair(
            '已同步展开脑区档案、三维透视与三向 T1w 解剖切片。',
            'Region profile, 3D focus, and 3-plane T1w slices are now synced.',
          ),
          hotspot: null,
          tags: [
            {
              id: 'region-slices',
              x: 75.5,
              y: 30,
              place: 'left',
              defaultOpen: true,
              short: pair('三向 T1w 解剖切片', '3-plane T1w slices'),
              what: pair(
                '右侧同步定位到轴向 (z)、冠状 (y)、矢状 (x) 切面，蓝区直指海马体素。',
                'Axial (z), coronal (y), and sagittal (x) slices automatically lock onto the ' +
                  'selected parcel.',
              ),
              how: pair(
                '拖动切面滑块可逐毫米浏览，对照 MNI152 T1w 结构像确认灰白质边界。',
                'Drag sliders to step millimeter by millimeter against the MNI152 T1w ' +
                  'anatomical underlay.',
              ),
            },
            {
              id: 'region-t1w-toggle',
              x: 91.5,
              y: 12.2,
              place: 'left',
              short: pair('T1w 底图开关', 'T1w underlay toggle'),
              what: pair(
                '一键切换「纯分区色块」与「MNI152 T1w 黑色结构像底图」。',
                'Switch between pure parcel masks and the MNI152 T1w anatomical MRI backdrop.',
              ),
              how: pair(
                '配图前可在此确认海马体素位于颞叶内侧灰质，而非邻近脑室或白质。',
                'Verify that parcel voxels align with medial temporal gray matter rather than ' +
                  'adjacent ventricles.',
              ),
            },
            {
              id: 'region-actions',
              x: 25.5,
              y: 78,
              place: 'right',
              short: pair('一键联动操作', 'Quick actions'),
              what: pair(
                '支持「+ 加上右侧」双侧对比、「多选叠加」组合脑区，以及「复制链接」分享视角。',
                'Add the contralateral parcel, stack multiple regions, or copy a link to share ' +
                  'this exact view.',
              ),
              how: pair(
                '链接编码了图谱、脑区与显示参数，合作者点开即可在浏览器复现同款三维画面。',
                'The URL encodes atlas, parcel, and view state so colleagues see the exact same ' +
                  '3D scene.',
              ),
            },
          ],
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
      '在 AAL3 图谱中搜索「海马」，点选左侧海马。对照三维模型和切片，看看它在颞叶内侧的什么位置。',
      'Search AAL3 for the left hippocampus. Compare the 3D view with the slices to ' +
        'find it in the medial temporal lobe.',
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
      stages: [
        {
          at: 0.08,
          prompt: pair(
            '点击底部「从网络开始」，切换到大尺度功能网络视角',
            'Click "Networks" at the bottom to explore functional networks',
          ),
          hotspot: {
            x: 45.2,
            y: 94.5,
            w: 9.4,
            h: 5.4,
            pillPlace: 'top',
            cta: pair('点这里进网络', 'Open Networks'),
          },
          tags: [],
        },
        {
          at: 4.95,
          prompt: pair(
            '点击大脑上亮蓝色的语言核心区，查看它的多网络覆盖占比',
            'Click the bright blue language parcel on the brain to inspect its network breakdown',
          ),
          hotspot: {
            x: 44.5,
            y: 60,
            w: 9.5,
            h: 13.5,
            pillPlace: 'right',
            cta: pair('下一步：点选脑区', 'Next: Pick parcel'),
          },
          tags: [
            {
              id: 'network-legend',
              x: 10,
              y: 84,
              place: 'top-right',
              defaultOpen: true,
              short: pair('颜色深浅 = 重叠占比', 'Darker = higher overlap'),
              what: pair(
                '蓝色越深表示该脑区与语言网络（DU15NET）的空间体素重叠比例越高。',
                'Deeper blue indicates a larger share of the parcel’s voxels inside the DU15NET ' +
                  'Language network.',
              ),
              how: pair(
                '逐体素比对 AAL3 分区与网络掩模（0% → 100%），直观区分核心节点与边缘节点。',
                'Computed voxel-by-voxel (0% to 100%) to distinguish core network hubs from ' +
                  'peripheral regions.',
              ),
            },
            {
              id: 'network-schemes',
              x: 29,
              y: 85,
              place: 'top',
              short: pair('8 套网络参考切换', '8 network references'),
              what: pair(
                '可在 Yeo 7/17、DU15NET（2024）、CAB-NP 12、Kong 17、Gordon 17 等方案间一键切换。',
                'Switch among Yeo 7/17, DU15NET (2024), CAB-NP 12, Kong 17, Gordon 17 and more.',
              ),
              how: pair(
                '所有方案统一配准在同一 MNI152 空间，切换即可横向比较网络边界差异。',
                'All references share MNI152 space so boundary shifts across schemes appear ' +
                  'immediately.',
              ),
            },
            {
              id: 'network-pills',
              x: 64,
              y: 86,
              place: 'top',
              short: pair('按网络点亮全脑', 'Highlight any network'),
              what: pair(
                '点击「语言」「默认 B」「额顶控制」标签，同时点亮相隔较远的功能协同皮层。',
                'Click Language, Default B, or Control pills to light up distant co-activated ' +
                  'cortical regions.',
              ),
              how: pair(
                '点「全部素白」清除高亮，或点右侧「筛选行」展开该参考下的全部网络。',
                'Use "All white" to clear highlights or expand rows to browse every network in ' +
                  'the scheme.',
              ),
            },
          ],
        },
        {
          at: 7.65,
          complete: true,
          prompt: pair(
            '已展开左侧额下回三角部的 DU15NET 多网络覆盖占比。',
            'DU15NET multi-network voxel overlap for Left IFG pars triangularis is now open.',
          ),
          hotspot: null,
          tags: [
            {
              id: 'network-coverage',
              x: 26.4,
              y: 45,
              place: 'right',
              defaultOpen: true,
              short: pair('多网络体素占比', 'Multi-network breakdown'),
              what: pair(
                '该脑区同时跨多个网络：语言网络占 39.4%，额顶控制 A 占 29.5%。',
                'This parcel spans multiple networks: 39.4% Language and 29.5% Frontoparietal ' +
                  'Control A.',
              ),
              how: pair(
                '逐个体素中心采样统计；未覆盖体素仍计入分母，因此各项之和可能低于 100%。',
                'Sampled per voxel center; uncovered voxels stay in the denominator so totals ' +
                  'may sit under 100%.',
              ),
            },
            {
              id: 'network-anatomy',
              x: 26.4,
              y: 27,
              place: 'right',
              short: pair('跨尺度联读', 'Anatomy + function'),
              what: pair(
                '同一卡片对齐解剖名称（布洛卡区核心）、MNI 质心与语义/句法/语音高频功能。',
                'Aligns anatomical name (Broca core), MNI centroid, and ' +
                  'semantic/syntactic/phonological functions.',
              ),
              how: pair(
                '无需切换软件即可把「解剖分区 × 大尺度网络 × 认知功能」三层信息一一对应。',
                'Connects parcel anatomy, large-scale network membership, and literature ' +
                  'functions in one card.',
              ),
            },
            {
              id: 'network-hub',
              x: 46,
              y: 60,
              place: 'right',
              short: pair('选中节点对比', 'Selected parcel focus'),
              what: pair(
                '选中脑区呈高饱和蓝色，同网络其余额颞叶节点保持淡蓝作为背景对照。',
                'The selected parcel glows vivid blue while partner language nodes stay shaded ' +
                  'for context.',
              ),
              how: pair(
                '继续点选大脑上任意其它蓝色区域，即可实时对比不同节点的网络归属结构。',
                'Click any other shaded parcel on the cortex to compare its network composition ' +
                  'live.',
              ),
            },
          ],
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
      stages: [
        {
          at: 0.08,
          prompt: pair(
            '点击底部「从坐标点开始」，粘贴论文里的 MNI 坐标定位',
            'Click "Coordinates" at the bottom to probe an MNI coordinate',
          ),
          hotspot: {
            x: 54.8,
            y: 94.5,
            w: 9.4,
            h: 5.4,
            pillPlace: 'top',
            cta: pair('点这里查坐标', 'Open Probe'),
          },
          tags: [],
        },
        {
          at: 4.95,
          prompt: pair(
            '点开「显示设置」打开三向 T1w 切片，用解剖底图核对坐标落点',
            'Open Display Settings to check the coordinate on T1w anatomical slices',
          ),
          hotspot: {
            x: 74.5,
            y: 4.6,
            w: 7.4,
            h: 5.4,
            pillPlace: 'bottom-left',
            cta: pair('下一步：核对切片', 'Next: Check slices'),
          },
          tags: [
            {
              id: 'probe-cross-atlas',
              x: 26.4,
              y: 32,
              place: 'right',
              defaultOpen: true,
              short: pair('10 套图谱同点对照', '10-atlas lookup'),
              what: pair(
                '同一点 (-25, -22, -11) 下，AAL3 与 Harvard-Oxford 标为「左侧海马」，纯皮层图谱如 Schaefer 显示「该点无标签」。',
                'At (-25, -22, -11), AAL3 & Harvard-Oxford report Left Hippocampus while ' +
                  'cortical-only atlases show no label.',
              ),
              how: pair(
                '各图谱按自身 NIfTI 仿射矩阵独立反算体素，绝不把越界点强行吸附到最近脑区。',
                'Each atlas applies its own inverse NIfTI affine independently—out-of-mask ' +
                  'points are never snapped.',
              ),
            },
            {
              id: 'probe-3d-pin',
              x: 51,
              y: 50,
              place: 'right',
              short: pair('3D 坐标定位针', '3D coordinate pin'),
              what: pair(
                '三维定位环精确停驻在输入毫米坐标上，同时点亮该点所属脑区轮廓。',
                'The 3D marker pins the exact MNI millimeter coordinate and highlights its ' +
                  'enclosing parcel.',
              ),
              how: pair(
                '拖动画面可绕坐标点 360° 旋转，直观判断它落在核团核心还是边缘边界。',
                'Drag to orbit 360° around the pin and inspect whether the peak sits at the ' +
                  'core or boundary.',
              ),
            },
            {
              id: 'probe-jump-region',
              x: 25.5,
              y: 81,
              place: 'right',
              short: pair('一键跳至完整脑区', 'Jump to full parcel'),
              what: pair(
                '确认归属后点「切到完整脑区」，直接进入该脑区的功能关联与支持文献页。',
                'Switch directly from a coordinate probe into the full region profile and ' +
                  'literature evidence.',
              ),
              how: pair(
                '也可点卡片顶部「复制链接」，将这组 MNI 坐标保存为可分享的网址。',
                'Or copy the URL at the top of the card to bookmark or share this exact MNI ' +
                  'coordinate.',
              ),
            },
          ],
        },
        {
          at: 7.65,
          complete: true,
          prompt: pair(
            '三维探针、10 套图谱对照与三向 T1w 十字准星已全部对齐。',
            'The 3D pin, 10-atlas lookup, and 3-plane T1w crosshairs are now aligned.',
          ),
          hotspot: null,
          tags: [
            {
              id: 'probe-crosshairs',
              x: 75.5,
              y: 51,
              place: 'left',
              defaultOpen: true,
              short: pair('三向十字准星联动', 'Synced 3-plane crosshairs'),
              what: pair(
                '轴向 (z = -11)、冠状 (y = -22)、矢状 (x = -25) 三组十字线与 3D 探针锁定同一点。',
                'Axial (z = -11), coronal (y = -22), and sagittal (x = -25) crosshairs lock ' +
                  'onto the exact 3D pin.',
              ),
              how: pair(
                '在 T1w 结构像上一眼确认：该论文峰值点正落在海马灰质内部，而非邻近脑室。',
                'Confirm directly on T1w anatomy that the paper’s peak lies inside hippocampal ' +
                  'gray matter.',
              ),
            },
            {
              id: 'probe-cortical-gap',
              x: 25.5,
              y: 57,
              place: 'right',
              short: pair('为何部分图谱无标签？', 'Why some atlases say "No label"'),
              what: pair(
                'Glasser 360、Schaefer 等为纯皮层图谱，不涵盖海马等皮层下核团，故如实显示无标签。',
                'Glasser 360 and Schaefer cover cortex only, so subcortical coordinates ' +
                  'honestly show no label.',
              ),
              how: pair(
                '这能帮你一眼识别纯皮层图谱无法标注深部核团的常见场景。',
                'Helps spot immediately when cortical-only atlases cannot label deep ' +
                  'subcortical peaks.',
              ),
            },
            {
              id: 'probe-3d-2d',
              x: 50,
              y: 50,
              place: 'top',
              short: pair('3D + 2D 空间互证', '3D + 2D cross-check'),
              what: pair(
                '同屏对照海马三维形态走向与 2D 切面落点，减少仅看文字坐标表的误判。',
                'Inspect 3D morphology and 2D anatomical cross-sections side by side to avoid ' +
                  'table misreads.',
              ),
              how: pair(
                '需要放入组会 PPT 或论文时，可用顶部「导出」直接存透明底 PNG。',
                'Use Export in the top bar to save transparent-background PNGs for lab slides ' +
                  'or manuscripts.',
              ),
            },
          ],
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
      '把论文中的 MNI152 坐标粘贴到坐标探针中。比较不同图谱怎样标注同一个位置，再用切片核对。',
      'Paste an MNI152 coordinate from a paper. Compare atlas labels at that point ' +
        'and check the slices.',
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
      stages: [
        {
          at: 0.08,
          prompt: pair(
            '点击底部「从功能开始」，按认知概念（工作记忆）检索全脑文献关联',
            'Click "Functions" at the bottom to search brain-wide literature associations',
          ),
          hotspot: {
            x: 64.5,
            y: 94.5,
            w: 9.4,
            h: 5.4,
            pillPlace: 'top',
            cta: pair('点这里查功能', 'Open Functions'),
          },
          tags: [],
        },
        {
          at: 4.95,
          prompt: pair(
            '点击排名第 1 的「右侧额中回 (12.65)」，展开统计四格表与文献证据',
            'Click #1 "Right middle frontal gyrus (12.65)" to open full statistics and study ' +
              'counts',
          ),
          hotspot: {
            x: 86.8,
            y: 27.4,
            w: 21.5,
            h: 4.6,
            pillPlace: 'left',
            cta: pair('下一步：点选第 1 名', 'Next: Pick #1'),
          },
          tags: [
            {
              id: 'function-legend',
              x: 10,
              y: 84,
              place: 'top-right',
              defaultOpen: true,
              short: pair('signed z ≠ 激活概率', 'signed z ≠ probability'),
              what: pair(
                '橙色越深代表该脑区与「工作记忆」在文献中的正向关联越强（已多重比较校正）。',
                'Warmer orange marks stronger positive literature association with Working ' +
                  'Memory after FDR correction.',
              ),
              how: pair(
                '基于 NeuroStore 2026-11 的 17,977 项人脑影像研究计算；反映文献共现，不代表激活幅度或因果。',
                'Built from 17,977 human studies in NeuroStore 2026-11; reflects co-occurrence, ' +
                  'not magnitude or causality.',
              ),
            },
            {
              id: 'function-heatmap',
              x: 46,
              y: 48,
              place: 'left',
              short: pair('全脑额顶环路热图', 'Frontoparietal heatmap'),
              what: pair(
                '双侧额中回与顶下回呈深橙色，素白脑区表示未达到正向显著阈值。',
                'Bilateral middle frontal and inferior parietal parcels glow warm orange; white ' +
                  'areas are non-significant.',
              ),
              how: pair(
                '全脑 166 个 AAL3 分区独立检验后汇总着色，一眼看清经典工作记忆网络。',
                'All 166 AAL3 parcels are tested independently and mapped directly onto the 3D ' +
                  'cortex.',
              ),
            },
            {
              id: 'function-ranking',
              x: 75.5,
              y: 50,
              place: 'left',
              short: pair('22 个显著脑区排名', '22 significant parcels'),
              what: pair(
                '右侧自动筛出通过校正的 22 个显著脑区，并按 signed z 从高到低排列。',
                'Automatically filters to the 22 significant regions ranked by signed z from ' +
                  'highest to lowest.',
              ),
              how: pair(
                '点抽屉顶部「换一项」即可随时切换情景记忆、语言理解等其它认知概念。',
                'Click "Switch term" at the top of the drawer to explore another cognitive ' +
                  'concept.',
              ),
            },
          ],
        },
        {
          at: 7.65,
          complete: true,
          prompt: pair(
            '已展开右侧额中回的 signed z、双重校正 q 值与 2×2 研究数四格表。',
            'Signed z, dual FDR q-values, and the 2×2 study table for Right MFG are now open.',
          ),
          hotspot: null,
          tags: [
            {
              id: 'function-stats',
              x: 26.4,
              y: 40,
              place: 'right',
              defaultOpen: true,
              short: pair('signed z & 双重 q 值', 'signed z & FDR q-values'),
              what: pair(
                '同步报告 signed z (12.65)、卡方校正 q 值 (4.46e-35) 与 Fisher 精确检验 q 值 (3.51e-33)。',
                'Reports signed z (12.65), Chi-square FDR q (4.46e-35), and Fisher exact FDR q ' +
                  '(3.51e-33).',
              ),
              how: pair(
                '结合卡方与 Fisher 精确检验，避免稀疏概念仅凭大样本近似高估显著性。',
                'Pairing Chi-square with Fisher exact FDR safeguards against sparse-count ' +
                  'inflation.',
              ),
            },
            {
              id: 'function-table',
              x: 26.4,
              y: 55,
              place: 'right',
              short: pair('透明 2×2 研究数四格表', 'Transparent 2×2 study table'),
              what: pair(
                '666 项研究同时记录了该脑区坐标与「工作记忆」标注，对照 11,351 项背景研究。',
                '666 studies report both this parcel and Working Memory versus 11,351 ' +
                  'background studies.',
              ),
              how: pair(
                '完整公开统计原始频数，让你直接核对效应来源而非盲信黑盒分数。',
                'Exposes the raw contingency counts behind every p/q-value instead of an opaque ' +
                  'score.',
              ),
            },
            {
              id: 'function-drawer-tabs',
              x: 75.5,
              y: 14,
              place: 'left',
              short: pair('排名 / 切片随时互切', 'Switch ranking & slices'),
              what: pair(
                '右侧抽屉可在「功能排名」与「体素切片」间一键切换，点「完整数据」可追溯原始论文。',
                'Toggle the right drawer between Ranking and Voxel Slices, or open Full Data to ' +
                  'trace source papers.',
              ),
              how: pair(
                '写文献综述或查脑区功能分工时，可一路核对到具体论文与报告坐标。',
                'Trace every statistical claim down to primary papers and reported MNI ' +
                  'coordinates.',
              ),
            },
          ],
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
