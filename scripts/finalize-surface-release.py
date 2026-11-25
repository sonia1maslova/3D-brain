# -*- coding: utf-8 -*-
"""Finalize the verified local surface-mode release without publishing it."""
from pathlib import Path
import datetime
import hashlib
import json
import shutil
import subprocess
import zipfile

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / 'source'
RESULTS = SOURCE / 'test-results/native-surface-20261102'

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')

html_sha = digest(ROOT / '3D_brain.html')
for path in [SOURCE / 'index.html', SOURCE / 'dist/index.html']:
    assert digest(path) == html_sha, f'HTML differs: {path}'

reports = {}
for key, path in {
    'native': RESULTS / 'integrated-browser-report.json',
    'native_extra': RESULTS / 'extra-browser-report.json',
    'volume_names': SOURCE / 'test-results/name-match-check.json',
    'volume_clipping': SOURCE / 'test-results/clipping-fix-20261102/report.json',
}.items():
    report = json.loads(path.read_text(encoding='utf-8'))
    assert report['passed'] and report['html_sha256'] == html_sha, f'Report is not current: {path}'
    reports[key] = {'path': path.relative_to(ROOT).as_posix(), 'passed': True, 'checks': len(report['checks'])}

# Save actual final test output rather than only copying a previous pass count.
tests = subprocess.run(['node', '--test', 'tests/*.test.mjs'], cwd=SOURCE,
                       stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding='utf-8')
(RESULTS / 'unit-tests.txt').write_text(tests.stdout, encoding='utf-8')
assert tests.returncode == 0, tests.stdout
assert 'tests 69' in tests.stdout and 'pass 69' in tests.stdout, 'Review changed unit-test count.'
native_count = reports['native']['checks'] + reports['native_extra']['checks']

readme_path = ROOT / 'README.md'
s = readme_path.read_text(encoding='utf-8').replace(
    '最终构建、整体验证和发布包核对待本轮集成完成，详见原生表面模式说明。',
    '离线构建与真实浏览器检查已通过，详见[原生表面模式说明](./3D_brain-原生表面模式说明.md)和[本轮验证记录](./source/test-results/native-surface-20261102/README.md)。')
readme_path.write_text(s, encoding='utf-8')

p = SOURCE / 'README.md'
s = p.read_text(encoding='utf-8').replace(
    '本轮最终离线构建和浏览器整体验证仍待集成完成；本文下方的历史测试数字不自动成为新模式的验证结果。',
    '本轮离线构建、69项单元测试和真实浏览器检查已通过；新模式结果与下方历史测试记录分开保存，见[本轮验证记录](./test-results/native-surface-20261102/README.md)。')
p.write_text(s, encoding='utf-8')
shutil.copyfile(p, SOURCE / 'dist/README.md')

p = ROOT / '3D_brain-网站构建知识总览与需求沟通.md'
s = p.read_text(encoding='utf-8').replace(
    '新增模式的最终构建、浏览器整体验证和发布包核对仍待本轮集成完成。',
    '新增模式已完成离线构建与浏览器验证，结果见[本轮验证记录](./source/test-results/native-surface-20261102/README.md)。')
s = s.replace('最终整体验证待完成', '离线浏览器验证已通过')
p.write_text(s, encoding='utf-8')

p = ROOT / '3D_brain-当前实现与参数.md'
s = p.read_text(encoding='utf-8')
if '新增原生表面模式：' not in s:
    s = s.replace('# 3D_brain：当前实现方法与参数说明',
        '# 3D_brain：当前实现方法与参数说明\n\n> 2026-11-02 新增原生表面模式：支持GIfTI `.label.gii`与CIFTI-2 `.dlabel.nii`，使用配套标准曲面直接显示顶点分区。该模式不使用下文的体素等值面提取和平滑流程。工作流、边界细分算法、关键参数与统计限制见[原生表面模式说明](./3D_brain-原生表面模式说明.md)。', 1)
p.write_text(s, encoding='utf-8')

p = ROOT / '3D_brain-原生表面模式说明.md'
s = p.read_text(encoding='utf-8').replace(
    '最终离线构建、真实浏览器整体验证及发布包核对仍待本轮集成完成；旧体素模式的测试成绩不作为新表面模式的验证结果。',
    '离线构建、单元测试和真实浏览器检查已完成；证据见[本轮验证记录](./source/test-results/native-surface-20261102/README.md)。体素回归与表面验证分别记录，不将旧测试成绩当作新功能证据。')
s = s.replace('这些是文件和拓扑检查，不等于本轮完整应用已通过验证。', '这些是文件和拓扑检查。应用层另有真实浏览器验证。')
s = s.replace('本次最终整体验证仍待完成。建议按以下层次验收，并保存版本指纹、报告和单独图片：',
    f'已完成69项单元测试、{native_count}项表面浏览器检查，并检查原体素模式。真实数据包括fs_LR32k与fsaverage5；另检查自带曲面、多图层、改名改色、选区和导出。报告含交付HTML的SHA-256；截图分别保存，没有拼成一张。详见[主模式报告](./source/test-results/native-surface-20261102/integrated-browser-report.json)和[补充报告](./source/test-results/native-surface-20261102/extra-browser-report.json)。\n\n验证按以下层次区分：')
s = s.replace('4. **公开工具对照**：', '4. **尚未完成的公开工具对照**：')
s = s.replace('原体素模式已有的测试只证明原来覆盖的行为；本版应另外运行其回归检查，确认新增表面模式没有破坏体素名称、网格、切片和导出。最终通过项数和截图路径由本轮实际执行报告补充。',
    '原体素模式的浏览器工作流、名称匹配和裁切回归已通过。命令、覆盖范围与限制见[本轮验证记录](./source/test-results/native-surface-20261102/README.md)。这些检查证明数据对应及交互流程一致，不能代替独立的解剖学验证。')
if '| 标准视角安全系数 |' not in s:
    s = s.replace('| 边界默认状态 | 开启 | 可在显示设置关闭 |',
        '| 边界默认状态 | 开启 | 可在显示设置关闭 |\n| 标准视角安全系数 | 1.04 | 以模板包围盒计算相机距离，保留完整模型 |\n| 窗口宽高比变化 | `min(1,旧宽高比)/min(1,新宽高比)` | 调整相机距离，保留方向和相对缩放，避免窄屏切边 |')
p.write_text(s, encoding='utf-8')

summary = f'''# 表面模式验证记录

日期：2026-11-02。交付页面SHA-256：`{html_sha}`。

本轮69项单元测试通过；表面模式浏览器检查{native_count}项通过。真实数据验证覆盖fs_LR32k、fsaverage5、GIfTI与CIFTI、自带曲面、多图层、源标签0、名称表、颜色、高亮、边界、导出和手机显示。16项是集成检查组，内部还包含多条数据断言，不表示只检查16个顶点。

| 证据 | 结果与范围 |
|---|---|
| [单元测试输出](./unit-tests.txt) | 69通过，0失败；包括原体素回归、解析、对应、边界、拾取、面积与相机 |
| [主模式报告](./integrated-browser-report.json) | {reports['native']['checks']}项；逐顶点标签与模板坐标、模式往返、实际点击、边界、手机完整投影、生成中切换 |
| [补充报告](./extra-browser-report.json) | {reports['native_extra']['checks']}项；真实fsaverage5、自带曲面、错误半球、多图层、改名改色、原文件字节与OBJ坐标 |
| [体素名称回归](../name-match-check.json) | {reports['volume_names']['checks']}项；名称匹配、候选、别名、切片联动、离线与三种宽度 |
| [体素裁切回归](../clipping-fix-20261102/report.json) | {reports['volume_clipping']['checks']}项；100%裁切关闭、四档平滑、实际点击与部分裁切恢复 |
| [入口检查](../delivery-check.json) | 直接HTML和开发模板跳转可用，包含样式、三维、名称和切片 |

浏览器测试使用本机Chrome，禁止HTTP/HTTPS。表面报告没有页面错误或外网请求。导出测试在真实下载链接处核对数据字节；未自动验证操作系统保存对话框。标准模板坐标没有被声明为通用MNI152坐标。

图片分别保存：[表面总览](./integrated-surface-desktop.png)、[选区高亮](./integrated-surface-selected.png)、[手机](./integrated-surface-mobile.png)、[fsaverage5](./extra-fsaverage5-import.png)、[自带曲面](./extra-custom-real-import.png)。没有拼图或密集图注。

复查命令（在source目录）：

```text
npm test
node scripts/native-surface-check.mjs
node scripts/native-surface-extra-check.mjs
node scripts/name-match-check.mjs
node scripts/clipping-check.mjs
node scripts/browser-check.mjs
node scripts/check-delivery.mjs ../3D_brain.html templates/app.html
```

本轮验证证明文件对应与交互流程一致。独立Connectome Workbench逐顶点对照和解剖专家检查尚未执行。GIfTI顶点数相同不能证明顶点顺序配套，仍须核对模板体系、密度、半球和来源。
'''
(RESULTS / 'README.md').write_text(summary, encoding='utf-8')
shutil.copyfile(RESULTS / 'integrated-surface-desktop.png', ROOT / '3D_brain-表面模式预览.png')
metadata = {
    'schema': '3d-brain-surface-release-validation-v1',
    'checked_at_utc': datetime.datetime.now(datetime.timezone.utc).isoformat(),
    'html_sha256': html_sha, 'unit_tests': {'passed': 69, 'failed': 0, 'command': 'node --test tests/*.test.mjs'},
    'reports': reports,
    'source_sha256': {str(p.relative_to(SOURCE)).replace('\\', '/'): digest(p)
                      for folder in ['src', 'templates', 'scripts', 'tests']
                      for p in sorted((SOURCE / folder).glob('*')) if p.is_file()},
    'scope': 'Offline local release; no external publication or independent anatomical validation.',
}
write_json(RESULTS / 'release-validation.json', metadata)

# Both archives contain the same verified HTML. Do not distribute interviews,
# local service configuration, node_modules or unrelated project directories.
common = [ROOT / '3D_brain.html', ROOT / '打开3D_brain.cmd', ROOT / 'README.md',
          ROOT / 'THIRD_PARTY_LICENSES.txt', ROOT / '3D_brain-预览.png', ROOT / '3D_brain-表面模式预览.png']
common += sorted(ROOT.glob('3D_brain-*.md'))
runtime = common + [p for p in RESULTS.glob('*') if p.is_file() and p.suffix in ['.md', '.json', '.png', '.txt'] and p.name != 'package-check.json']
runtime += [p for p in (SOURCE / 'public/surface').rglob('*') if p.is_file()]
source = common + [p for p in SOURCE.rglob('*') if p.is_file()
                   and not any(part.startswith('.') or part in ['node_modules', '__pycache__'] for part in p.relative_to(SOURCE).parts)
                   and p.name != 'package-check.json']
packages = []
for name, files in [('3D_brain-可直接运行.zip', runtime), ('3D_brain-源码.zip', source)]:
    target = ROOT / name
    with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED, compresslevel=7) as archive:
        for p in sorted(set(files)):
            archive.write(p, Path('3D_brain') / p.relative_to(ROOT))
    with zipfile.ZipFile(target) as archive:
        assert archive.testzip() is None
        assert hashlib.sha256(archive.read('3D_brain/3D_brain.html')).hexdigest() == html_sha
        assert not any('node_modules/' in p or '/.openai/' in p or '/访谈录音/' in p for p in archive.namelist())
    packages.append({'file': name, 'bytes': target.stat().st_size, 'sha256': digest(target), 'zip_integrity': True, 'entry_matches': True})
write_json(RESULTS / 'package-check.json', {'html_sha256': html_sha, 'packages': packages})
print(json.dumps({'html_sha256': html_sha, 'unit_tests': 69, 'surface_checks': native_count, 'packages': packages}, ensure_ascii=False, indent=2))
