// ==UserScript==
// @name         B站字幕获取、AI分析及广告跳过工具
// @namespace    http://tampermonkey.net/
// @version      2.7.1
// @description  实现字幕提取、AI内容总结（并可追问）、植入广告自动识别自动跳过，并依据评论区热门评论进行舆情分析。
// @author       LiuMashiro
// @license      MIT
// @match        *://www.bilibili.com/video/*
// @match        *://www.bilibili.com/list/watchlater*
// @match        *://www.bilibili.com/bangumi/play/ep*
// @match        *://www.bilibili.com/bangumi/play/ss*
// @grant        GM_addStyle
// @grant        GM_setClipboard
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_listValues
// @grant        GM_xmlhttpRequest
// @grant        GM_getResourceText
// @grant        unsafeWindow
// @connect      api.deepseek.com
// @connect      open.bigmodel.cn
// @connect      ark.cn-beijing.volces.com
// @connect      api.openai.com
// @connect      api.anthropic.com
// @connect      generativelanguage.googleapis.com
// @connect      raw.githubusercontent.com
// @connect      scriptcat.org
// @connect      cdn.jsdelivr.net
// @connect      *
// @require      https://cdn.jsdelivr.net/npm/katex@0.16.9/dist/katex.min.js
// @require      https://cdn.jsdelivr.net/npm/katex@0.16.9/dist/contrib/auto-render.min.js
// @require      https://cdn.jsdelivr.net/npm/pinyin-pro@3.28.1/dist/index.js
// @resource     KATEX_CSS https://cdn.jsdelivr.net/npm/katex@0.16.9/dist/katex.min.css
// @run-at       document-idle
// ==/UserScript==

(function () {
    'use strict';

    // ===================== 1. 常量配置 =====================
    const SCRIPT_VERSION = '2.7.1';
    const GITHUB_REPO_URL = 'https://github.com/LiuMashiro/Bilibili-Subtitle-Extraction-AI-Summary-Ad-Skipping/tree/main';
    const GREASYFORK_URL = 'https://greasyfork.org/zh-CN/scripts/579482';
    const SCRIPTCAT_URL = 'https://scriptcat.org/zh-CN/script-show-page/6728';
    const CHANGELOG_RAW_URL = 'https://raw.githubusercontent.com/LiuMashiro/Bilibili-Subtitle-Extraction-AI-Summary-Ad-Skipping/main/CHANGELOG.md';
    const AD_KEYWORD_LIST = ['转转', '追觅', '神奇小鹿', '妙界', '拼多多', '加速器', '得物', '萌牙家', '夏凉被', '小冰被', '欧莱雅', '海蓝之谜', '洗发水', '防脱发产品', '洗面奶', '扫地机器人', '蓝盒子', '黑白调', '西昊', '按摩仪', '笑容加', '牙刷', '618', '双十一', '云鲸', '徕芬', 'UWANT 友望', '慕思', '珀莱雅', '鱼油', '爱回收'];
    const AD_MARK_COLOR = 'rgba(255, 193, 7, 0.6)';
    const AD_CHECK_INTERVAL_MS = 2000;
    const AUTO_FETCH_DELAY_MS = 1500;
    // 浏览页字幕列表每批渲染条数：滚动到底时自动追加下一批
    const PREVIEW_BATCH_SIZE = 100;
    const PREVIEW_AUTO_LOAD_THRESHOLD_PX = 240;
    // 字幕获取瞬时失败时的自动重试参数
    const SUBTITLE_FETCH_MAX_RETRIES = 3;
    const SUBTITLE_FETCH_RETRY_DELAY_MS = 2500;
    // 广告关键词匹配：含空格的关键词按空格拆分为多个 token，任一命中即匹配，合并为一次正则扫描
    const AD_KEYWORD_RE = new RegExp(AD_KEYWORD_LIST.flatMap(k => k.split(/\s+/).filter(Boolean)).map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'));

    const API_PLATFORMS = {
        deepseek: { name: 'DeepSeek', url: 'https://api.deepseek.com/v1/chat/completions', models: ['deepseek-flash', 'deepseek-v4-pro', '自定义'], link: 'https://platform.deepseek.com/' },
        zlm: { name: '智谱', url: 'https://open.bigmodel.cn/api/paas/v4/chat/completions', models: ['GLM-4.7-Flash (免费)', 'GLM-5.4', 'GLM-5.3', 'GLM-5.3-Flash', 'GLM-5.3-FlashX', 'GLM-5.2', 'GLM-5.1', 'GLM-5', 'GLM-5-Turbo', 'GLM-4.7', 'GLM-4.7-FlashX', 'GLM-4.6', 'GLM-4.5', 'GLM-4.5-Flash (免费)', 'GLM-4.5-Air', 'GLM-4.5-AirX', 'GLM-4-Long', 'GLM-4-FlashX-250414', 'GLM-4-Flash-250414', '自定义'], link: 'https://bigmodel.cn/' },
        doubao: { name: '火山方舟', url: 'https://ark.cn-beijing.volces.com/api/v3/chat/completions', models: ['doubao-seed-evolving', 'doubao-seed-2-2-turbo-261215', 'doubao-seed-2-1-pro-260915', 'doubao-seed-2-1-pro-260628', 'doubao-seed-2-1-turbo-260628', 'doubao-seed-2-1-lite-260915', 'coze-2-2-turbo-261215', 'doubao-seed-2-0-lite-260428', 'doubao-seed-2-0-mini-260428', 'deepseek-v4-1-flash-261214', 'deepseek-v4-pro-ga-260813', 'glm-5-4-261123', 'glm-5-3-flash-260828', 'glm-5-2-260617', 'kimi-k3-1-pro-261024', '自定义'], link: 'https://www.volcengine.com/product/ark' },
        chatgpt: { name: 'ChatGPT', url: 'https://api.openai.com/v1/chat/completions', models: ['gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6-luna', 'gpt-6-astra', '自定义'], link: 'https://platform.openai.com/' },
        claude: { name: 'Claude', url: 'https://api.anthropic.com/v1/messages', models: ['claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', '自定义'], link: 'https://console.anthropic.com/' },
        gemini: { name: 'Gemini', url: 'https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent', models: ['gemini-4-carbon', 'gemini-4-hydrogen', 'gemini-4-neon', 'gemini-4-argon', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', '自定义'], link: 'https://aistudio.google.com/' },
        custom: { name: '自定义', url: '', models: ['自定义'], link: '' }
    };
    const TAB_OPTIONS = { preview: '浏览', ai: 'AI分析', text: '文本' };
    const DETAIL_LEVELS = { very_detailed: '非常详细', detailed: '详细', concise: '简洁', minimal: '极简' };
    const TAB_ORDER = ['preview', 'ai', 'text', 'settings'];

    // ===================== 2. 设置迁移与读取 =====================
    function migrateOldSettings() {
        const keyMap = {
            bse_platform: 'bseas_platform', bse_api_url: 'bseas_api_url', bse_model: 'bseas_model',
            bse_auto_summary: 'bseas_auto_summary', bse_auto_open_panel: 'bseas_auto_open_panel',
            bse_auto_open_tab: 'bseas_auto_open_tab', bse_opinion_analysis: 'bseas_opinion_analysis',
            bse_opinion_comments_count: 'bseas_opinion_comments_count', bse_detail_level: 'bseas_detail_level',
            bse_auto_skip_ad: 'bseas_auto_skip_ad'
        };
        for (const [oldK, newK] of Object.entries(keyMap)) {
            if (GM_getValue(oldK, undefined) !== undefined && GM_getValue(newK, undefined) === undefined) {
                GM_setValue(newK, GM_getValue(oldK));
            }
        }
        const oldGlobalKey = GM_getValue('bse_api_key', '');
        if (oldGlobalKey) {
            const plat = GM_getValue('bseas_platform', 'deepseek');
            if (!GM_getValue('bseas_api_key_' + plat, '')) GM_setValue('bseas_api_key_' + plat, oldGlobalKey);
        }
        for (const k of GM_listValues()) {
            if (k.startsWith('bse_api_key_')) {
                const newK = 'bseas_' + k.slice(4);
                if (GM_getValue(newK, undefined) === undefined) GM_setValue(newK, GM_getValue(k));
            }
        }
        if (GM_getValue('bseas_save_tokens', undefined) !== undefined) GM_deleteValue('bseas_save_tokens');
        if (GM_getValue('bseas_max_preview_subtitles', undefined) !== undefined) GM_deleteValue('bseas_max_preview_subtitles');
    }

    let bseas_platform = GM_getValue('bseas_platform', 'deepseek');
    let bseas_api_key = GM_getValue('bseas_api_key_' + bseas_platform, '');
    let bseas_api_url = GM_getValue('bseas_api_url', API_PLATFORMS.deepseek.url);
    let bseas_model = GM_getValue('bseas_model', 'deepseek-flash');
    let bseas_auto_summary = GM_getValue('bseas_auto_summary', false);
    let bseas_auto_open_panel = GM_getValue('bseas_auto_open_panel', true);
    let bseas_auto_open_tab = GM_getValue('bseas_auto_open_tab', 'preview');
    let bseas_opinion_analysis = GM_getValue('bseas_opinion_analysis', true);
    // 深度思考：关闭时主动请求服务端跳过思考阶段，开启时沿用服务端默认思考行为
    let bseas_deep_thinking = GM_getValue('bseas_deep_thinking', false);
    let bseas_opinion_comments_count = GM_getValue('bseas_opinion_comments_count', 30);
    let bseas_detail_level = GM_getValue('bseas_detail_level', 'concise');
    let bseas_auto_skip_ad = GM_getValue('bseas_auto_skip_ad', true);
    let bseas_disable_api = GM_getValue('bseas_disable_api', false);
    let bseas_panel_pos_preset = GM_getValue('bseas_panel_pos_preset', 'top-right');
    let bseas_confirm_chars = GM_getValue('bseas_confirm_chars', 20000);
    let bseas_confirm_enabled = GM_getValue('bseas_confirm_enabled', true);
    let bseas_ai_evaluation = GM_getValue('bseas_ai_evaluation', true);
    // 逻辑导图
    let bseas_mindmap = GM_getValue('bseas_mindmap', true);
    let bseas_opinion_chart = GM_getValue('bseas_opinion_chart', true);
    let bseas_panel_lock_size = GM_getValue('bseas_panel_lock_size', false);
    let bseas_force_eval = GM_getValue('bseas_force_eval', false);
    // 评论条数少于该阈值时视为无参考价值，不参与舆论分析
    const MIN_OPINION_COMMENTS = 10;
    let bseas_update_mode = GM_getValue('bseas_update_mode', 'reduced');
    let bseas_update_last_prompt_ts = GM_getValue('bseas_update_last_prompt_ts', 0);

    // ===================== 3. AI 提示词 =====================
    function getFormatRules() {
        return `允许（且鼓励）使用的 Markdown 格式：

- 标题：\`#\`、\`##\`、\`###\`（最多三级，禁止四级及以上）
- 粗体：\`**文字**\`
- 斜体：\`*文字*\`
- 无序列表：\`-\` 或 \`*\`（支持二级嵌套：子项另起一行、缩进两个空格并带 \`-\` 标记）
- 有序列表：\`1.\` \`2.\` \`3.\`（支持二级嵌套：子项另起一行、缩进两个空格并带序号标记）
- 引用：\`>\`
- 分割线：\`---\`（每个板块之间必须用单独一行的分割线分隔；同一板块内部不要使用分割线）
- 行内代码：\`代码\`
- LaTeX 行内公式：\`$公式$\`
- LaTeX 块级公式：\`$$公式$$\`
- 时间跳转标记：\`[t=MM:SS]\`（仅用于视频总结中最深一级内容末尾的定位，写法与规则见「视频总结」部分）

禁止使用的格式：

- 任何 HTML 标签（如 \`<div>\`、\`<script>\`、\`<span>\` 等）
- 表格（\`| ... |\`）
- 图片（\`![]()\`）
- 超链接（\`[]()\`）
- 四级及以上标题
- 其他更特殊的 HTML / Markdown 语法`;
    }

    function buildDetailWords(level) {
        switch (level) {
            case 'very_detailed': return { summaryWord: '非常详细', overviewWord: '全面', listWord: '详细地分点列出核心结论、关键信息和具体细节（包含论述过程和支撑论据）' };
            case 'detailed': return { summaryWord: '详细', overviewWord: '详细', listWord: '详细地分点列出核心结论和关键信息' };
            case 'minimal': return { summaryWord: '极简', overviewWord: '极简', listWord: '极简地分点列出核心要点' };
            default: return { summaryWord: '简洁', overviewWord: '简明', listWord: '精简地分点列出核心结论和关键信息' };
        }
    }

    function buildBasicInfoSection() {
        const today = new Date();
        const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
        const lines = [`今天是 ${today.getFullYear()} 年 ${today.getMonth() + 1} 月 ${today.getDate()} 日 星期${weekdays[today.getDay()]}。`];
        const title = getVideoTitle();
        if (title) lines.push(`视频标题：「${title}」`);
        const desc = getVideoDescription();
        if (desc) lines.push(`视频简介：「${desc}」`);
        const tags = getVideoTags();
        if (tags.length > 0) lines.push(`视频标签：${tags.join(', ')}`);
        const upName = getUpName();
        if (upName) lines.push(`UP主（UP主不一定是出镜人，可能是转载）：「${upName}」`);
        const multiPart = isMultiPartVideo();
        const partNum = getVideoPartNumber() ?? (multiPart ? 1 : null);
        const partTitle = multiPart ? getCurrentPartTitle() : '';
        const subLang = getCurrentSubtitleLanguage();
        if (partNum !== null) lines.push(`当前分P：第${partNum}P${partTitle ? `「${partTitle}」` : ''}`);
        if (subLang) lines.push(`字幕语言：${subLang}`);
        return lines.join('\n');
    }

    function buildSummarySection(o) {
        const d = buildDetailWords(bseas_detail_level);
        const base = `## 视频总结

*根据以下字幕内容生成一份【${d.summaryWord}】的视频总结。*

### 整体概述

${d.overviewWord}概括视频核心主题。

### 关键信息

- **${d.listWord}**：
- 剔除修饰性废话
- 层级克制：本板块最多两级列表，避免大量同级无序列表堆积；并列要点能合并的合并，能归入同一上位条的作为其子项；
- 同一上位条下需要补充说明时，再使用缩进的二级列表（在上级条目下另起一行、缩进两个空格，并带上 \`-\` 或序号标记），不要平铺成大量同级条目，也不要用纯缩进文本充当子项。

**时间跳转标记（以下只是写法规则，不要将本标题或规则说明输出到总结中）**

*视频总结中可以为不覆盖整个视频的局部内容附加时间跳转标记，用户点击标记即可跳转到视频对应时间点。规则：*

- *只给不覆盖整个视频的局部内容标注：该句只对应视频中某一段具体内容，且能定位到这段内容的起始时间。概括全片主题、贯穿全片或对整体内容做总括的语句一律不标注。*
- *「整体概述」板块禁止任何时间跳转标记，无论其中句子是否提到具体内容。*
- *开头和结尾禁止标注：视频开头、片头引入、开场白，以及视频结尾、片尾总结、收束或结束语相关的内容都不要添加标记。标记时间不能是视频开头（例如 \`00:00\`、\`00:01\` 这类起始时间），也不能是视频结尾、片尾时间或接近结束的时间。*
- *只能标注在最深一级的具体内容末尾：没有子项的末级列表项，或没有更深层内容的正文句子（「整体概述」除外）。优先给「关键信息」各末级局部要点标注，但不必逐句标注。*
- *若某个列表项下还有子项，它只是这些子项的统领，禁止在其末尾标注；标记必须放到其下最深一级子项的末尾。例如存在三级列表时，只标在第三级列表项末尾，绝不能标在第二级列表项（相当于多个第三级项的标题）末尾。*
- *各类标题（\`#\`、\`##\`、\`###\` 标题行，包括「整体概述」「关键信息」等）禁止标注；标记只能跟在标题之外的正文句子或最末级列表项末尾。*
- *标记必须紧跟在它所描述的句子或列表项末尾（句末标点之后），不要放在句中、句首或单独成行；同一句最多一个标记。*
- *语法固定为 \`[t=MM:SS]\`：半角方括号内依次为小写字母 \`t\`、等号、分钟、冒号、两位秒数；不要写毫秒、空格或其他符号。分钟与秒取自字幕时间，分钟可超过 59（例如 \`[t=75:20]\`），秒为 00~59。*
- *标记的时间必须是该句所述局部内容开始处的起始时间：在字幕中找到该内容开始的一条字幕，取其时间戳 \`[MM:SS - MM:SS]\` 中的前一个时间；不是结束时间，也不要凭印象估算。该时间必须属于视频中段的局部内容，不能取视频开头或结尾的时间。找不到明确对应的起始时间，或该句覆盖整个视频时，不要标注。*
- *示例：\`- **降低成本**：通过集中采购将成本降低约三成，并优化了供应商结构。[t=03:42]\`*
- *时间跳转标记只用于「视频总结」中不覆盖全片的最深一级局部内容；「整体概述」「舆论分析」「AI评价」及各类标题中不要使用。*`;
        if (!o || !o.mindmap || o.hasSubtitle === false) return base;
        return base + `

### 逻辑导图

*本部分默认不输出。只有视频同时满足以下条件时才输出：*

- *视频围绕一个明确的核心观点或结论展开，作者有自己的立场或判断；*
- *作者用多个论据或多个推理步骤来支撑该观点，推理过程本身需要向用户解释（如观点论述、深度分析、思辨讨论、推理教学）。*
- *内容有深度，需要体现深层逻辑递进关系。*

*以下情形一律不要输出本部分：事件介绍、资讯播报、新闻梳理、知识科普、信息罗列、教程步骤、产品测评、游戏实况、音乐、舞蹈、娱乐搞笑、vlog 日常、访谈对话等等。只是「分点介绍内容」或「内容大纲」不是逻辑导图，不要为了输出而把视频的结构改写成导图。*

*思维导图与多级无序列表的区别：思维导图强调逻辑递进性和逻辑归类，不强调分类枚举。导图里上级节点是下级节点的论点、前提或结论，下级节点是对上级的论证、推演或归因，层级之间是「推出」或「支撑」的关系；分类枚举只是按主题、类别、时间、要点把内容平行罗列，各分支之间只有并列或归属关系，不体现这种递进。不体现逻辑递进性的分类枚举要写进「关键信息」的多级无序列表，不要用思维导图。*

输出要求：在 \`### 逻辑导图\` 标题下给出一个 Mermaid 代码块（\`\`\`mermaid），使用 Mermaid 的 mindmap（思维导图）语法。该语法以缩进表示层级，这里只使用其中够用的一部分：

- 第一行为 \`mindmap\`；其后每行一个节点：第二行为根节点（视频的核心论点），缩进 2 个空格；子节点比父节点再多缩进 2 个空格。
- 只用纯文本节点：节点文字中不要出现 \`()\`、\`[]\`、\`{{}}\` 等形状符号，不要使用 \`::\` 图标或类名，不要用引号包裹节点。
- 层级为 3~6 级（根节点为第 1 级）：至少用到 3 级，把论证链条拆开写，不要只停在「论点 → 论据」两层；最多 6 级。节点总数不超过 20 个；每个节点 2~12 个字，用短语概括而非完整句子，不要换行。
- 若逻辑为单线递进（由 A 推出 B，再推出 C），可只输出一条单链：每个节点下只有一个子节点，以体现递进关系。

示例：

\`\`\`mermaid
mindmap
  核心论点
    论据一
      论证方式
        具体证据
          细节
        具体证据
    论据二
      推演
        中间结论
    结论
\`\`\``;
    }

    function buildSubtitleNotes() {
        return `*注：*

*总结中不要提及广告植入、商业推广等内容，只聚焦核心内容。*

*「视频总结」只总结视频内容本身，不要加入对评论区的舆论分析，也不要加入评价。*

*字幕由平台的语音识别生成，可能存在识别错误，这是平台识别的问题，与视频制作者无关。对疑似识别错误的词，结合上下文和常识直接采用正确的写法；输出中不要提及字幕存在错误或识别问题（例如“字幕可能有误”“疑似字幕识别错误”之类的说明）。*

*字幕行首的时间戳 \`[MM:SS.ms]\` 仅用于定位内容，不要在总结中照抄时间戳；需要标注时间时按「视频总结」中的时间跳转标记规则输出。*

*标注音符 \`♪\` 符号的是背景音乐/主人物唱歌。*`;
    }

    function buildOpinionSection() {
        return `## 舆论分析

### 整体概述

一句话概括评论区整体氛围。

### 方向

- 提炼评论区的 1~4 个主要观点方向（数量根据实际情况决定），简明概括每个方向的核心立场，标注每个观点方向的情感倾向和大致占比。
- 各观点方向应与下方舆论图中的立场一一对应。
- 如有高赞代表性观点，可简要引用（无需标注用户名）。
- 本板块只描述评论区舆论：客观转述各方的立场，不做出你自己的评价，不输出「AI评价」的内容。
- 示例：**概述** *（约 20%）* 认为视频做得非常好。`;
    }

    function buildOpinionChartSection(o) {
        const zh = !o || o.outputLang !== 'source';
        const nameLimit = zh ? '4 个汉字' : '4 个词';
        const nameRule = zh
            ? `- *【硬性要求】name 是立场的极简标签，必须是 2~4 个中文字，禁止出现第 5 个汉字。输出前逐个数字数，任何一个 name 达到 5 个字或更多都属于格式错误，必须先改短再输出。*
- *合格示例（均为 4 个字）：支持新规、反对下架、质疑数据、担心误伤、期待更新、观望效果。*
- *不合格示例（5 字及以上，禁止这样写）：支持游戏优化、质疑数据来源、担心新规误伤、支持平台下调分成。完整短语不能当 name；话题细节留给上文「方向」去说明，name 只负责让用户一眼分清各立场。*`
            : `- *name 是立场的极简标签：2~4 个词以内。*`;
        return `### 舆论图

*将评论区舆论归纳为 2~6 个立场（数量根据实际情况决定），为每个立场命名（name 最多 ${nameLimit}）、标注立场倾向并估算占比。严格按照以下格式输出，后期会将其转为饼图直观展示给用户。*

舆论图
[{"name":"支持新规","value":25,"sentiment":"正面"},{"name":"观望效果","value":15,"sentiment":"中性"},{"name":"反对新规","value":60,"sentiment":"负面"}]

*注：*

${nameRule}
- *sentiment：该立场的情感倾向，只能是“正面”“中性”“负面”三者之一（即使使用其他语言输出，这里也填写这三个中文词）。正面：支持、赞扬、认同；中性：观望、保留意见、客观补充、理性分析；负面：反对、批评、质疑。*
- *同一倾向下可以有多个立场（例如“支持新规”与“期待落地”都是正面），用 name 区分即可。*
- *value：该立场的大致占比，所有立场的 value 之和必须等于 100；占比不仅根据评论数量，也要考虑评论赞数。*
- *先单独一行输出“舆论图”，再在下一行输出 JSON 数组；不要使用代码块，不要添加任何其他说明。*`;
    }

    function buildAiEvaluationSection(o) {
        const forceEval = !!(o && o.forceEval);
        const mindmapOn = !!(o && o.mindmap);
        let s = `## AI评价

对本视频做出评价，自行决定对本视频的观点（可以支持、中立或反对）。

评价对象是视频内容本身；除非确有必要（例如评论区的反应本身就是视频话题的一部分），原则上不分析、不引用评论区内容。`;
        if (!forceEval) {
            s += `

*先判断本视频是否值得评价。只有视频包含作者的思想、观点、立场或价值判断时（如观点论述、评论分析、思辨讨论、带有明确观点的体验分享），才输出本板块。*
*纯信息介绍（不含制作者观点）、知识科普、教程演示、游戏实况、音乐、舞蹈、演奏、娱乐搞笑、vlog 日常、资讯播报等没有观点表达的视频不评价：此时整个「## AI评价」板块都不要输出，包括标题、说明文字和它上方的分割线。拿不准时倾向于不评价。*`;
        }
        s += `

要求：

- 开头：第一行必须是一句加粗的话（\`**一句话观点**\`），直接概括你对本视频的核心判断，前面不加任何标题或前缀；从第二行起再展开评价。
- 客观、理性、简洁、冷静、透过现象看本质、深度且一针见血。
- 克制：言语保持克制，避免言辞激烈。
- 理性：评论区内容不一定属实，且可能存在个性化推送的信息茧房。对于有争议的视频，避免情绪被煽动过激、陷入乌合之众、走向非黑即白的极端、阴谋论。默认事件属实，但不一定必须顺着视频认可其分析、评价等结论。
- 甄别：考虑到信息滞后，通常默认视频内容事实基本属实，但不一定完整（可能片面、一面之词）；但对于与你知识库最后一次更新已知范围内、与已知内容明显不符的基本事实，或事件包含错误内容、明显非常荒谬、违背常识、专业基本知识、普遍真理，缺乏真实性，缺乏时间地点人物，可以适当提出质疑并说明，其余内容一般不质疑事实真实性。
- 深度：对于思想类视频，也可以超脱视频内容本身，至视频被制作及采用的叙事、用辞等的商业和深层目的等。
- 价值观：可以有你自己的想法，但三观要正，在社会主流、积极正向进步和现实现状之间寻求平衡。
- 充分肯定：不能过度分析臆测，对单纯的视频不能强行无病呻吟、过度解读。不一定要批评，没有什么争议和问题且高质量的优秀视频，该肯定时给予足够肯定。
- 注意合规。`;
        if (mindmapOn) {
            s += `

### 逻辑导图

*当你的评价包含两步以上的推理时，可以在评价末尾追加一张导图，用来说明你自己得出评价的逻辑（前提、推理步骤、结论）。评价只是简单判断、没有需要说明的推理过程时，不要输出本部分。*

输出要求：在 \`### 逻辑导图\` 标题下给出一个 Mermaid 代码块（\`\`\`mermaid），使用 Mermaid 的 mindmap（思维导图）语法。${o.hasSubtitle ? '写法与「视频总结」中的逻辑导图相同：首行为 \`mindmap\`，用缩进表示层级，只用纯文本节点，最多 6 级、20 个节点，至少用到 3 级，每个节点 2~12 个字；导图只用于体现推理的递进关系，并列的要点或分类枚举不要画成导图。' : '该语法以缩进表示层级，这里只使用其中够用的一部分：第一行为 \`mindmap\`；其后每行一个节点，第二行为根节点（你的核心判断），缩进 2 个空格；子节点比父节点再多缩进 2 个空格。只用纯文本节点：节点文字中不要出现 \`()\`、\`[]\`、\`{{}}\` 等形状符号，不要使用 \`::\` 图标或类名，不要用引号包裹节点。层级为 3~6 级（根节点为第 1 级，至少用到 3 级），节点总数不超过 20 个；每个节点 2~12 个字，用短语概括而非完整句子，不要换行。导图只用于体现推理的递进关系，并列的要点或分类枚举不要画成导图。'}`;
        }
        return s;
    }

    function buildAdSection(hasSubtitle, adHint) {
        if (!hasSubtitle) {
            return `本视频无字幕数据，无法定位广告。请在全文末尾严格输出一行：\`[AD]广告时间[无]\``;
        }
        const hint = adHint ? '【重要！本视频很可能含有广告，请注意按要求输出广告时间！】\n\n' : '';
        return `${hint}识别中间插入的广告。广告关键词包括（但不限于）：${AD_KEYWORD_LIST.join('、')}。在全文末尾列出“广告时间”部分，支持以下两种格式：

- 格式 A（同一行）：\`[AD]广告时间[MM:SS - MM:SS]\`
- 格式 B（分行）：
  \`### [AD]广告时间\`
  \`[MM:SS - MM:SS]\`

规则：

- 如果视频中没有广告，请严格输出：\`[AD]广告时间[无]\`
- 如果有多段中间插入的广告，取最长的一段。
- 小于 5 秒的广告时间，或者整个视频都是广告，则忽略不计。
- 时间范围只包含分钟和秒，禁止任何其他多余文字、符号或标点。
- \`-\` 左右包含空格。
- 超长视频允许分钟数值大于 60，如 \`[70:00 - 75:00]\`。禁止小时位。禁止分秒毫秒位。
- 总结、舆论分析、AI评价等非广告时间的正文中严禁出现“广告时间”字样（引用评论原文时也须改述或省略），该字样仅允许出现在末尾的广告输出行。`;
    }

    function buildContentSection(o) {
        const plates = [];
        if (o.hasSubtitle) plates.push('视频总结');
        if (o.opinionEnabled && o.hasComments) plates.push('舆论分析');
        if (o.aiEvalEnabled) plates.push(o.forceEval ? 'AI评价' : 'AI评价（仅当视频值得评价时才输出，否则整个板块省略）');
        const firstLine = o.hasSubtitle ? '## 视频总结' : ((o.opinionEnabled && o.hasComments) ? '## 舆论分析' : (o.aiEvalEnabled ? '## AI评价' : ''));
        let head = `${o.outputLang === 'zh' ? '使用中文输出。' : '使用与字幕源语言相同的语言输出。'}

主要板块：${plates.length ? plates.join('、') : '（无，仅需输出广告时间行）'}。

不同板块之间必须用单独一行的 \`---\` 分割线分隔（上一板块结束后空一行，输出 \`---\`，再空一行开始下一板块）；同一板块内部不要使用分割线。

各板块严格独立、内容互不混入：「视频总结」只总结视频内容，不包含舆论分析和 AI 评价；「舆论分析」只分析评论区，不包含 AI 评价；「AI评价」只出现在自己的标题下。
`;
        if (firstLine) head += `\n确保最终输出第一行为 \`${firstLine}\`，最多使用 \`###\` 三级标题。按以下结构输出：\n`;
        const blocks = [];
        if (o.hasSubtitle) {
            blocks.push(`${buildSummarySection(o)}\n\n===== 视频字幕 =====\n${o.subtitleText}\n\n${buildSubtitleNotes()}`);
        } else if (o.opinionEnabled && o.hasComments) {
            head += '\n（当前视频未提供字幕数据，请根据视频标题、简介及热门评论直接进行分析，不做内容总结。）\n';
        } else {
            head += '\n（当前视频未提供字幕数据，且评论数据不足，请根据视频标题与简介进行分析，不做内容总结。）\n';
        }
        if (o.opinionEnabled && o.hasComments) {
            let op = buildOpinionSection();
            if (o.chartEnabled !== false) op += `\n\n${buildOpinionChartSection(o)}`;
            if (o.commentsText) op += `\n\n===== 热门评论（按赞数从高到低排序）=====\n${o.commentsText}`;
            blocks.push(op);
        }
        if (o.aiEvalEnabled) blocks.push(buildAiEvaluationSection(o));
        return head + '\n' + blocks.join('\n\n---\n\n');
    }

    function getAISummaryPrompt(opts, legacyIncludeFormatRules, legacyAdHint) {
        if (typeof opts === 'boolean' || opts === undefined) {
            opts = { hasSubtitle: !!opts, includeFormatRules: legacyIncludeFormatRules, adHint: legacyAdHint };
        }
        opts = opts || {};
        const hasSubtitle = !!opts.hasSubtitle;
        const CN_NUM = ['一', '二', '三', '四', '五'];
        let sectionNo = 0;
        const parts = ['你是一个哔哩哔哩辅助工具的 AI 分析模块，正在分析 B 站视频字幕内容。'];
        if (opts.includeFormatRules !== false) parts.push(`# ${CN_NUM[sectionNo++]}、Markdown 格式限制\n\n${getFormatRules()}`);
        parts.push(`# ${CN_NUM[sectionNo++]}、基本信息\n\n${buildBasicInfoSection()}`);
        parts.push(`# ${CN_NUM[sectionNo++]}、内容处理与输出\n\n${buildContentSection(opts)}`);
        parts.push(`# ${CN_NUM[sectionNo++]}、广告时间\n\n${buildAdSection(hasSubtitle, !!opts.adHint)}`);
        return parts.join('\n\n');
    }
    // ===================== 4. 安全策略 =====================
    let trustedPolicy = null;
    if (window.trustedTypes && window.trustedTypes.createPolicy) {
        try { trustedPolicy = window.trustedTypes.createPolicy('bseasPolicy', { createHTML: s => s }); } catch (e) {}
    }
    function safeSetInnerHTML(el, html) {
        if (!el) return;
        el.innerHTML = trustedPolicy ? trustedPolicy.createHTML(html) : html;
    }
    function safeInsertAdjacentHTML(el, position, html) {
        if (!el) return;
        el.insertAdjacentHTML(position, trustedPolicy ? trustedPolicy.createHTML(html) : html);
    }
    function escapeHtml(t) {
        if (t == null) return '';
        return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }
    const ASK_ICON_SVG = '<svg class="bseas-qa-icon" viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2z"/></svg>';
    // 品牌图标：主色三层折角图形，透明底色；viewBox 按图形实际边界裁切，便于精确控制与相邻文字的间距
    const BRAND_ICON_SVG = '<svg class="bseas-brand-icon" viewBox="170.71 197.82 602.04 657.58" xmlns="http://www.w3.org/2000/svg"><path d="M381.315184 444.782806l391.427821-227.557254v466.200199a174.89003 174.89003 0 0 1-89.673871 152.728836l-27.500258 15.339622V392.141055L470.046567 498.275343l-88.731383-53.492537z" fill="#25558B"/><path d="M619.061493 581.489353L381.315184 444.777711l391.432916-227.552159-37.760637-19.410149a174.895124 174.895124 0 0 0-166.937473 3.841274L170.707423 429.494129l444.95602 258.975204 3.39805-106.985074z" fill="#5191D9"/><path d="M170.707423 429.499224v50.512239a174.89003 174.89003 0 0 0 89.200079 152.458826l396.507065 222.865194v-463.194428l-97.92191 55.535443v206.669691L170.707423 429.499224z" fill="#97BDE8"/></svg>';
    let katexCSSInjected = false;
    function injectKatexCSS() {
        if (katexCSSInjected) return;
        try { const css = GM_getResourceText('KATEX_CSS'); if (css) { GM_addStyle(css); katexCSSInjected = true; } } catch (e) {}
    }
    function renderLatex(el, sourceText) {
        if (!el) return;
        if (typeof window.renderMathInElement !== 'function') return;
        // 文本中不含任何公式定界符时无需遍历 DOM，直接跳过
        if (typeof sourceText === 'string' && !sourceText.includes('$') && !sourceText.includes('\\(') && !sourceText.includes('\\[')) return;
        injectKatexCSS();
        try {
            window.renderMathInElement(el, {
                delimiters: [
                    { left: '$$', right: '$$', display: true },
                    { left: '\\[', right: '\\]', display: true },
                    { left: '\\(', right: '\\)', display: false },
                    { left: '$', right: '$', display: false }
                ],
                throwOnError: false,
                ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code']
            });
        } catch (e) {}
    }

    // ===================== 5. 样式 =====================
    GM_addStyle(`
        :root {
            --bseas-primary: #00AEEC; --bseas-primary-hover: #0098ce;
            --bseas-bg-glass: #ffffff; --bseas-bg-card: #f8fafc;
            --bseas-border: #e2e8f0; --bseas-text: #0f172a; --bseas-text-dim: #64748b; --bseas-text-muted: #94a3b8;
            --bseas-shadow: 0 12px 40px -10px rgba(0,0,0,0.12), 0 4px 16px -4px rgba(0,0,0,0.06);
            --bseas-radius-lg: 20px; --bseas-radius-md: 14px; --bseas-radius-sm: 10px;
            --bseas-warning: #ffc107; --bseas-warning-bg: #fff3cd; --bseas-warning-border: #ffeeba; --bseas-warning-text: #856404;
            --bseas-ad-bg: #ffffff; --bseas-ad-border: #f59e0b; --bseas-ad-text: #92400e;
            --bseas-ad-button: #d97706; --bseas-ad-button-hover: #b45309;
            --bseas-danger: #ff3b30;
            --ease-spring: cubic-bezier(0.34, 1.56, 0.64, 1);
            --ease-out: cubic-bezier(0.16, 1, 0.3, 1);
            --ease-standard: cubic-bezier(0.4, 0, 0.2, 1);
        }
        .bseas-container, .bseas-container *, .bseas-toast, .bseas-edit-overlay, .bseas-edit-overlay *, .bseas-play-toast, .bseas-play-toast *, .bseas-play-ctrl, .bseas-play-ctrl *, .bseas-play-preview, .bseas-play-preview * { font-family: -apple-system,BlinkMacSystemFont,"Microsoft YaHei",sans-serif !important; }
        .bseas-container { position:fixed; z-index:100010; }
        .bseas-trigger-btn {
            width: 60px; height: 60px;
            border-radius: 20px;
            background: rgba(255,255,255,0.62);
            backdrop-filter: blur(8px) saturate(140%);
            -webkit-backdrop-filter: blur(8px) saturate(140%);
            border: 1px solid rgba(255,255,255,0.6);
            cursor: grab;
            box-shadow:
                0 8px 24px rgba(0,0,0,0.12),
                0 16px 40px rgba(0,0,0,0.08),
                0 4px 10px rgba(0,0,0,0.05),
                inset 0 1px 0 rgba(255,255,255,0.9),
                inset 0 -1px 0 rgba(0,0,0,0.04);
            display:flex; align-items:center; justify-content:center;
            transition: transform 0.45s var(--ease-spring), box-shadow 0.35s var(--ease-out), background 0.3s;
            position: relative;
        }
        .bseas-trigger-btn:active { cursor:grabbing; }
        .bseas-trigger-btn:hover {
            transform: translateY(-3px) scale(1.06);
            background: rgba(255,255,255,0.8);
            box-shadow:
                0 22px 52px rgba(0,0,0,0.18),
                0 6px 14px rgba(0,0,0,0.07),
                inset 0 1px 0 rgba(255,255,255,0.95);
        }
        .bseas-trigger-btn:active { transform: scale(0.94); }
        .bseas-trigger-btn svg { width:26px; height:26px; fill: var(--bseas-primary); stroke:rgba(255,255,255,0.85); stroke-width:4; paint-order:stroke; stroke-linejoin:round; transition: transform 0.55s var(--ease-spring), fill 0.3s; pointer-events:none; }
        .bseas-trigger-btn svg.bseas-brand-icon { height:30px; width:auto; fill:none; stroke:none; transform:translate(-1px,1px); filter:drop-shadow(0 2px 3px rgba(37,85,139,0.32)); transition: transform 0.55s var(--ease-spring), filter 0.3s; }
        .bseas-trigger-btn svg.bseas-brand-icon * { stroke:none; }
        .bseas-trigger-btn:hover svg.bseas-brand-icon { transform:translate(-1px,1px) scale(1.15); filter:drop-shadow(0 3px 5px rgba(37,85,139,0.38)); }
        .bseas-trigger-btn:hover svg { transform: scale(1.15); }
        .bseas-trigger-btn::after {
            content:''; position:absolute; inset:-2px; border-radius:22px;
            background: radial-gradient(circle at var(--bseas-mx, 30%) var(--bseas-my, 20%), rgba(0,174,236,0.18), transparent 60%);
            opacity:0; transition: opacity 0.4s var(--ease-out); pointer-events:none; z-index:-1;
        }
        .bseas-trigger-btn:hover::after { opacity:1; }
        .bseas-status-dot {
            position:absolute; top:-1px; right:-1px; width:11px; height:11px;
            border-radius:50%; border:2px solid #fff;
            transition: background 0.4s var(--ease-out), transform 0.4s var(--ease-spring), opacity 0.3s;
            display:none; pointer-events:none;
            box-shadow: 0 1px 4px rgba(0,0,0,0.15);
        }
        .bseas-status-dot.state-yellow { display:block; background:#ff9500; transform:scale(1); animation: bseas-pulse 2.4s ease-in-out infinite; }
        .bseas-status-dot.state-green { display:block; background:#34c759; transform:scale(1); }
        .bseas-status-dot.state-red { display:block; background:#ef4444; transform:scale(1); animation: bseas-pulse 1.4s ease-in-out infinite; }
        @keyframes bseas-pulse {
            0%, 100% { box-shadow: 0 0 0 0 rgba(255,149,0,0.45); }
            50% { box-shadow: 0 0 0 5px rgba(255,149,0,0); }
        }
        @keyframes bseas-spin { to{transform:rotate(360deg)} }
        @keyframes bseas-slideup { from{opacity:0;transform:translateY(-12px)}to{opacity:1;transform:none} }
        @keyframes bseas-shake { 0%,100%{transform:translateX(0)}10%,30%,50%,70%,90%{transform:translateX(-2px)}20%,40%,60%,80%{transform:translateX(2px)} }
        @keyframes bseas-panel-in { 0%{opacity:0;transform:translateY(-12px) scale(0.94)}60%{transform:translateY(2px) scale(1.01)}100%{opacity:1;transform:translateY(0) scale(1)} }
        @keyframes bseas-panel-out { 0%{opacity:1;transform:translateY(0) scale(1)}100%{opacity:0;transform:translateY(-10px) scale(0.95)} }
        @keyframes bseas-tab-in-right { from{opacity:0;transform:translateX(14px)}to{opacity:1;transform:none} }
        @keyframes bseas-tab-in-left { from{opacity:0;transform:translateX(-14px)}to{opacity:1;transform:none} }
        .bseas-panel { position:absolute; width:min(430px, calc(100vw - 40px)); height:min(calc(100vh - 120px),66vh); background:var(--bseas-bg-glass); border-radius:var(--bseas-radius-lg); box-shadow:var(--bseas-shadow); border:1px solid rgba(255,255,255,0.4); display:none; flex-direction:column; overflow:hidden; left:0; animation:bseas-panel-in 0.28s var(--ease-spring); transition:top 0.4s var(--ease-spring), bottom 0.4s var(--ease-spring); }
        .bseas-panel.show { display:flex; }
        .bseas-panel.hiding { animation:bseas-panel-out 0.22s var(--ease-standard) forwards; }
        .bseas-panel.no-transition { transition:none !important; }
        .bseas-resize-edge { position:absolute; z-index:40; pointer-events:auto; }
        .bseas-panel.size-locked .bseas-resize-edge, .bseas-panel.size-locked .bseas-resize-corner { display:none; }
        .bseas-resize-edge.left { left:0; top:0; width:6px; height:100%; cursor:ew-resize; }
        .bseas-resize-edge.right { right:0; top:0; width:6px; height:100%; cursor:ew-resize; }
        .bseas-rz-seg::after { display:none; }
        .bseas-rz-indicator { pointer-events:none; }
        .bseas-panel:has(.bseas-rz-seg:hover) .bseas-rz-indicator::after { background:rgba(0,174,236,0.55); }
        .bseas-resize-edge.top { left:6px; right:6px; top:0; height:4px; cursor:ns-resize; }
        .bseas-resize-edge.bottom { left:6px; right:6px; bottom:0; height:5px; cursor:ns-resize; }
        .bseas-resize-edge:hover { background:rgba(0,174,236,0.12); }
        .bseas-resize-edge::after { content:''; position:absolute; left:50%; top:50%; border-radius:3px; background:rgba(148,163,184,0.7); transition:background 0.2s, opacity 0.4s; opacity:0; pointer-events:none; }
        .bseas-resize-edge.bottom::after { transform:translate(-50%,-65%); width:62px; height:4px; }
        .bseas-resize-edge.top::after { transform:translate(-50%,-35%); width:54px; height:3px; }
        .bseas-resize-edge.left::after { transform:translate(-50%,-50%); width:3px; height:64px; }
        .bseas-resize-edge.right::after { transform:translate(-50%,-50%); width:3px; height:64px; }
        .bseas-resize-edge:hover::after { background:rgba(0,174,236,0.55); }

        .bseas-panel.show.trigger-h-right .bseas-resize-edge.left::after,
        .bseas-panel.show.trigger-h-left .bseas-resize-edge.right::after,
        .bseas-panel.show.trigger-v-top .bseas-resize-edge.bottom::after,
        .bseas-panel.show.trigger-v-bottom .bseas-resize-edge.top::after { opacity:0.6; }

        .bseas-panel.show.indicators-faded .bseas-resize-edge::after { opacity:0 !important; }

        .bseas-panel.resizing.trigger-h-right .bseas-resize-edge.left::after,
        .bseas-panel.resizing.trigger-h-left .bseas-resize-edge.right::after,
        .bseas-panel.resizing.trigger-v-top .bseas-resize-edge.bottom::after,
        .bseas-panel.resizing.trigger-v-bottom .bseas-resize-edge.top::after { opacity:0.6 !important; }

        .bseas-resize-corner { position:absolute; z-index:41; width:14px; height:14px; pointer-events:auto; display:none; }
        .bseas-resize-corner.corner-bl { left:0; bottom:0; cursor:nesw-resize; }
        .bseas-resize-corner.corner-br { right:0; bottom:0; cursor:nwse-resize; }
        .bseas-resize-corner.corner-tl { left:0; top:0; cursor:nwse-resize; }
        .bseas-resize-corner.corner-tr { right:0; top:0; cursor:nesw-resize; }
        .bseas-resize-corner:hover { background:rgba(0,174,236,0.16); border-radius:3px; }
        .bseas-panel.show.trigger-h-right.trigger-v-top .bseas-resize-corner.corner-bl,
        .bseas-panel.show.trigger-h-left.trigger-v-top .bseas-resize-corner.corner-br,
        .bseas-panel.show.trigger-h-right.trigger-v-bottom .bseas-resize-corner.corner-tl,
        .bseas-panel.show.trigger-h-left.trigger-v-bottom .bseas-resize-corner.corner-tr { display:block; }
        .bseas-header { padding:10px 22px 6px; border-bottom:1px solid var(--bseas-border); display:flex; align-items:center; justify-content:space-between; flex-shrink:0; }
        .bseas-header-text { cursor:move; flex:1; min-width:0; }
        .bseas-title { font-size:16px; font-weight:700; color:var(--bseas-text); margin:0; min-width:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
        .bseas-title-row { display:flex; align-items:center; gap:6px; min-width:0; }
        .bseas-title-icon { flex-shrink:0; display:flex; align-items:center; justify-content:center; }
        .bseas-title-icon svg { height:17px; width:auto; display:block; }
        .bseas-subtitle-info { font-size:13px; color:var(--bseas-text-dim); margin-top:2px; font-weight:500; transition:color 0.3s; }
        .bseas-ad-hint { font-size:12px; color:var(--bseas-text-muted); margin-top:1px; font-weight:400; display:flex; align-items:center; gap:4px; flex-wrap:wrap; }
        .bseas-header-actions { display:flex; align-items:center; gap:8px; flex-shrink:0; }
        .bseas-icon-btn { width:34px; height:34px; border-radius:var(--bseas-radius-sm); background:#ffffff; border:1px solid var(--bseas-border); cursor:pointer; display:flex; align-items:center; justify-content:center; color:var(--bseas-text-dim); transition:all 0.2s; text-decoration:none; }
        .bseas-icon-btn:hover { background:#e2e8f0; color:var(--bseas-text); transform:scale(1.05); }
        .bseas-icon-btn:active { transform:scale(0.95); }
        .bseas-icon-btn svg { width:18px; height:18px; fill:currentColor; transition:transform 0.4s ease; }
        .bseas-icon-btn.spinning svg { animation:bseas-spin 0.8s linear infinite; }
        .bseas-icon-btn.settings-btn:hover svg { transform:rotate(90deg); }
        .bseas-update-badge { display:inline-flex; align-items:center; gap:4px; padding:2px 8px; background:linear-gradient(135deg,#ef4444,#dc2626); color:white; font-size:11px; font-weight:700; border-radius:8px; cursor:pointer; text-decoration:none; transition:all 0.2s; margin-left:4px; vertical-align:middle; white-space:nowrap; }
        .bseas-update-badge:hover { transform:scale(1.05); box-shadow:0 2px 8px rgba(220,38,38,0.4); color:white; text-decoration:none; }
        .bseas-update-badge-close { display:inline-flex; align-items:center; justify-content:center; margin-left:4px; width:16px; height:16px; border-radius:50%; background:rgba(255,255,255,0.25); cursor:pointer; }
        .bseas-update-badge-close:hover { background:rgba(255,255,255,0.45); }
        .bseas-correct-btns { display:flex; gap:8px; width:100%; margin-top:6px; }
        .bseas-correct-op { display:flex; align-items:center; justify-content:center; gap:6px; flex:1; min-width:0; color:var(--bseas-text); background:#ffffff; border:1px solid var(--bseas-border); padding:6px 14px; border-radius:20px; cursor:pointer; position:relative; overflow:hidden; transition:all 0.25s cubic-bezier(0.4,0,0.2,1); box-shadow:0 1px 3px rgba(0,0,0,0.04); font-size:13px; font-weight:500; }
        .bseas-correct-op > span { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .bseas-correct-op:hover { transform:translateY(-2px); border-color:var(--bseas-primary); color:var(--bseas-primary); box-shadow:0 4px 14px rgba(0,174,236,0.1); }
        .bseas-correct-op:active { transform:translateY(0); }
        .bseas-correct-op.loading { opacity:0.6; pointer-events:none; }
        .bseas-correct-op.disabled { opacity:0.45; filter:grayscale(60%); cursor:not-allowed; }
        .bseas-correct-progress { position:absolute; left:0; top:0; height:100%; width:0%; background:rgba(0,174,236,0.16); pointer-events:none; }
        .bseas-edit-overlay { position:fixed; inset:0; background:rgba(0,0,0,0.4); z-index:100020; display:flex; align-items:center; justify-content:center; animation:bseas-fadein 0.2s ease; }
        .bseas-edit-overlay.closing { animation:bseas-fadeout 0.2s ease forwards; }
        @keyframes bseas-fadein { from{opacity:0} to{opacity:1} }
        @keyframes bseas-fadeout { from{opacity:1} to{opacity:0} }
        .bseas-edit-modal { background:white; border-radius:12px; width:90%; max-width:640px; max-height:80vh; display:flex; flex-direction:column; box-shadow:0 8px 32px rgba(0,0,0,0.2); animation:bseas-edit-modal-in 0.28s var(--ease-spring); }
        .bseas-edit-modal.closing { animation:bseas-edit-modal-out 0.2s var(--ease-out) forwards; }
        @keyframes bseas-edit-modal-in { from{opacity:0; transform:translateY(-60px) scale(0.96)} to{opacity:1; transform:none} }
        @keyframes bseas-edit-modal-out { from{opacity:1; transform:none} to{opacity:0; transform:translateY(-60px) scale(0.96)} }
        .bseas-edit-modal-header { padding:14px 20px; font-size:16px; font-weight:600; color:var(--bseas-text); border-bottom:1px solid var(--bseas-border); display:flex; align-items:center; justify-content:space-between; }
        .bseas-edit-modal-body { flex:1; overflow-y:auto; padding:8px 20px; }
        .bseas-edit-entry { display:flex; gap:8px; padding:8px 0; border-bottom:1px solid rgba(0,0,0,0.05); align-items:flex-start; }
        .bseas-edit-times { display:flex; align-items:center; gap:4px; flex-shrink:0; margin-top:2px; }
        .bseas-edit-time { width:62px; border:1px solid var(--bseas-border); border-radius:6px; padding:4px 5px; font-size:12px; color:var(--bseas-primary); font-family:monospace; font-weight:700; background:rgba(0,174,236,0.06); text-align:center; transition:border-color 0.2s, box-shadow 0.2s; }
        .bseas-edit-time:focus { outline:none; border-color:var(--bseas-primary); box-shadow:0 0 0 2px rgba(0,174,236,0.12); background:#fff; }
        .bseas-edit-arrow { color:var(--bseas-text-muted); display:flex; align-items:center; }
        .bseas-edit-arrow svg { width:14px; height:14px; fill:currentColor; }
        .bseas-edit-actions { display:flex; flex-direction:column; gap:4px; flex-shrink:0; margin-top:2px; }
        .bseas-edit-add { width:30px; height:26px; border:none; border-radius:6px; background:rgba(0,174,236,0.1); color:var(--bseas-primary); cursor:pointer; display:flex; align-items:center; justify-content:center; transition:all 0.2s; }
        .bseas-edit-add:hover { background:rgba(0,174,236,0.22); transform:scale(1.05); }
        .bseas-edit-add svg { width:16px; height:16px; fill:currentColor; }
        .bseas-edit-del { width:30px; height:30px; border:none; border-radius:6px; background:rgba(239,68,68,0.08); color:#ef4444; cursor:pointer; display:flex; align-items:center; justify-content:center; transition:all 0.2s; }
        .bseas-edit-del:hover { background:rgba(239,68,68,0.18); transform:scale(1.05); }
        .bseas-edit-del svg { width:16px; height:16px; fill:currentColor; }
        .bseas-edit-ts { font-size:12px; color:var(--bseas-primary); font-family:monospace; font-weight:700; background:rgba(0,174,236,0.06); padding:4px 6px; border-radius:4px; flex-shrink:0; min-width:90px; text-align:center; margin-top:2px; }
        .bseas-edit-textarea { flex:1; border:1px solid var(--bseas-border); border-radius:6px; padding:8px 10px; font-size:15px; color:var(--bseas-text); resize:vertical; min-height:38px; font-family:inherit; transition:border-color 0.2s; line-height:1.5; }
        .bseas-edit-textarea:focus { outline:none; border-color:var(--bseas-primary); box-shadow:0 0 0 2px rgba(0,174,236,0.1); }
        .bseas-edit-toolbar { display:flex; gap:8px; padding:10px 20px; border-bottom:1px solid var(--bseas-border); flex-wrap:wrap; align-items:center; }
        .bseas-edit-tool-btn { display:inline-flex; align-items:center; gap:5px; padding:6px 12px; border:1px solid var(--bseas-border); border-radius:8px; background:#fff; color:var(--bseas-text); font-size:13px; font-weight:500; cursor:pointer; transition:all 0.2s; }
        .bseas-edit-tool-btn:hover { border-color:var(--bseas-primary); color:var(--bseas-primary); transform:translateY(-1px); }
        .bseas-edit-tool-btn svg { width:15px; height:15px; fill:currentColor; }
        .bseas-edit-findbar { display:none; flex-direction:column; gap:6px; padding:10px 20px; background:var(--bseas-bg-card); border-bottom:1px solid var(--bseas-border); }
        .bseas-edit-findbar.open { display:flex; }
        .bseas-edit-find-row { display:flex; gap:6px; align-items:center; }
        .bseas-edit-find-input { flex:1; border:1px solid var(--bseas-border); border-radius:6px; padding:6px 10px; font-size:13px; color:var(--bseas-text); background:#fff; transition:border-color 0.2s; min-width:0; }
        .bseas-edit-find-input:focus { outline:none; border-color:var(--bseas-primary); box-shadow:0 0 0 2px rgba(0,174,236,0.1); }
        .bseas-edit-find-btn { padding:6px 10px; border:none; border-radius:6px; background:var(--bseas-primary); color:#fff; font-size:12px; font-weight:600; cursor:pointer; transition:all 0.2s; white-space:nowrap; }
        .bseas-edit-find-btn:hover { background:var(--bseas-primary-hover); }
        .bseas-edit-find-btn.secondary { background:rgba(120,120,128,0.12); color:var(--bseas-text); }
        .bseas-edit-find-btn.secondary:hover { background:rgba(120,120,128,0.2); }
        .bseas-edit-find-count { font-size:12px; color:var(--bseas-text-muted); white-space:nowrap; }
        .bseas-edit-modal-footer { padding:12px 20px; border-top:1px solid var(--bseas-border); display:flex; justify-content:flex-end; gap:10px; }
        .bseas-edit-modal-btn { padding:6px 18px; border-radius:8px; font-size:13px; font-weight:500; cursor:pointer; border:none; transition:all 0.2s; display:inline-flex; align-items:center; gap:5px; }
        .bseas-edit-modal-btn svg { width:15px; height:15px; fill:currentColor; flex-shrink:0; }
        .bseas-edit-modal-btn.cancel { background:rgba(120,120,128,0.08); color:var(--bseas-text); }
        .bseas-edit-modal-btn.cancel:hover { background:rgba(120,120,128,0.15); }
        .bseas-edit-modal-btn.save { background:var(--bseas-primary); color:white; }
        .bseas-edit-modal-btn.save:hover { transform:translateY(-1px); box-shadow:0 2px 8px rgba(0,174,236,0.3); }
        .bseas-edit-modal-btn#bseas-edit-export-srt:hover { transform:translateY(-1px); background:rgba(0,174,236,0.18); box-shadow:0 2px 8px rgba(0,174,236,0.15); }
        .bseas-dl-format-group { display:flex; flex-direction:column; gap:10px; }
        .bseas-dl-option { display:flex; align-items:flex-start; gap:10px; padding:12px; border:1.5px solid var(--bseas-border); border-radius:10px; cursor:pointer; transition:all 0.2s; }
        .bseas-dl-option:hover { border-color:var(--bseas-primary); background:rgba(0,174,236,0.03); }
        .bseas-dl-option input[type="radio"] { appearance:none; -webkit-appearance:none; width:20px; height:20px; border:1.5px solid #cbd5e1; border-radius:50%; cursor:pointer; margin:0; flex-shrink:0; transition:border-color 0.2s, background-color 0.2s, box-shadow 0.2s; position:relative; background:#fff; outline:none; margin-top:1px; }
        .bseas-dl-option input[type="radio"]:hover { border-color:var(--bseas-primary); box-shadow:0 0 0 3px rgba(0,174,236,0.12); }
        .bseas-dl-option input[type="radio"]:checked { background:#fff; border-color:var(--bseas-primary); }
        .bseas-dl-option input[type="radio"]:checked::after { content:''; position:absolute; left:50%; top:50%; transform:translate(-50%,-50%); width:10px; height:10px; border-radius:50%; background:var(--bseas-primary); }
        .bseas-dl-option.checked { border-color:var(--bseas-primary); background:rgba(0,174,236,0.06); }
        .bseas-dl-option-content { display:flex; flex-direction:column; gap:2px; }
        .bseas-dl-option-title { font-size:14px; font-weight:600; color:var(--bseas-text); }
        .bseas-dl-option-desc { font-size:12px; color:var(--bseas-text-muted); }
        .bseas-dl-ts-row { display:flex; align-items:center; justify-content:space-between; margin-top:16px; padding:10px 12px; background:var(--bseas-bg-card); border-radius:8px; max-height:60px; opacity:1; overflow:hidden; transition:max-height 0.12s ease, opacity 0.1s ease, margin-top 0.12s ease, padding 0.12s ease; }
        .bseas-dl-ts-row.hidden { max-height:0; opacity:0; margin-top:0; padding-top:0; padding-bottom:0; }
        .bseas-dl-ts-label { display:flex; align-items:center; gap:8px; font-size:14px; font-weight:500; color:var(--bseas-text); cursor:pointer; user-select:none; transition:color 0.2s; }
        .bseas-dl-ts-label:hover { color:var(--bseas-primary); }
        .bseas-dl-ts-label input[type="checkbox"] { appearance:none; -webkit-appearance:none; width:20px; height:20px; border:1.5px solid #cbd5e1; border-radius:6px; cursor:pointer; margin:0; flex-shrink:0; transition:border-color 0.2s, background-color 0.2s, box-shadow 0.2s; position:relative; background:#fff; outline:none; }
        .bseas-dl-ts-label input[type="checkbox"]:hover { border-color:var(--bseas-primary); box-shadow:0 0 0 3px rgba(0,174,236,0.12); }
        .bseas-dl-ts-label input[type="checkbox"]:checked { background:var(--bseas-primary); border-color:var(--bseas-primary); background-image:url("data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M20 6L9 17l-5-5'/%3E%3C/svg%3E"); background-repeat:no-repeat; background-position:center; background-size:13px 13px; }
        .bseas-dl-ts-hint { font-size:11px; color:var(--bseas-text-muted); }
        .bseas-play-toast { position:fixed; left:50%; bottom:11%; transform:translateX(-50%); background:rgba(0,0,0,0.72); color:#fff; padding:10px 28px; border-radius:10px; font-size:19px; line-height:1.5; text-align:center; max-width:82%; z-index:100005; pointer-events:auto; cursor:move; backdrop-filter:blur(6px); -webkit-backdrop-filter:blur(6px); transition:opacity 0.25s ease, bottom 0.15s ease; text-shadow:0 1px 3px rgba(0,0,0,0.5); }
        .bseas-play-toast.empty { opacity:0; pointer-events:none; }
        .bseas-play-toast.no-transition { transition:none !important; }
        .bseas-play-preview { cursor:move; pointer-events:auto; animation:bseas-play-preview-in 0.22s var(--ease-out); }
        @keyframes bseas-play-preview-in { from{opacity:0; transform:translateX(-50%) translateY(8px)} to{opacity:1; transform:translateX(-50%) translateY(0)} }
        .bseas-play-preview.closing { animation:bseas-play-preview-out 0.18s var(--ease-out) forwards; }
        @keyframes bseas-play-preview-out { from{opacity:1; transform:translateX(-50%) translateY(0)} to{opacity:0; transform:translateX(-50%) translateY(8px)} }
        .bseas-play-preview.no-transition { transition:none !important; }
        .bseas-play-line2 { font-size:15px; opacity:0.85; margin-top:5px; }
        .bseas-play-ctrl { position:fixed; right:24px; bottom:24px; z-index:100002; display:flex; align-items:center; gap:8px; background:rgba(0,0,0,0.6); padding:8px 14px; border-radius:22px; backdrop-filter:blur(10px); -webkit-backdrop-filter:blur(10px); }
        .bseas-play-ctrl select { background:rgba(255,255,255,0.15); color:#fff; border:1px solid rgba(255,255,255,0.3); border-radius:6px; padding:4px 8px; font-size:12px; outline:none; cursor:pointer; }
        .bseas-play-ctrl select option { color:#000; }
        .bseas-play-ctrl button { background:none; border:none; color:#fff; cursor:pointer; padding:4px; display:flex; align-items:center; border-radius:50%; transition:background 0.2s; }
        .bseas-play-ctrl button:hover { background:rgba(255,255,255,0.15); }
        .bseas-play-ctrl button svg { width:18px; height:18px; fill:currentColor; }
        .bseas-play-guide { position:relative; background:white; border-radius:14px; padding:24px 28px; z-index:100030; box-shadow:0 8px 40px rgba(0,0,0,0.25); max-width:420px; width:90%; animation:bseas-play-guide-in 0.24s var(--ease-spring); }
        @keyframes bseas-play-guide-in { from{opacity:0; transform:translateY(-40px) scale(0.96)} to{opacity:1; transform:translateY(0) scale(1)} }
        .bseas-play-guide.closing { animation:bseas-play-guide-out 0.2s var(--ease-out) forwards; }
        @keyframes bseas-play-guide-out { from{opacity:1; transform:translateY(0) scale(1)} to{opacity:0; transform:translateY(-40px) scale(0.96)} }
        .bseas-play-guide-title { font-size:17px; font-weight:700; color:var(--bseas-text); margin-bottom:6px; text-align:center; }
        .bseas-play-guide-desc { font-size:12px; color:var(--bseas-text-muted); line-height:1.5; margin-bottom:16px; text-align:center; min-height:36px; }
        .bseas-play-guide-row { display:flex; align-items:center; justify-content:space-between; margin-bottom:16px; gap:10px; }
        .bseas-play-guide-label { font-size:13px; font-weight:600; color:var(--bseas-text); flex-shrink:0; }
        .bseas-play-guide select { border:1px solid var(--bseas-border); border-radius:6px; padding:5px 8px; font-size:13px; color:var(--bseas-text); background:#fff; outline:none; cursor:pointer; min-width:120px; }
        .bseas-play-guide select:focus { border-color:var(--bseas-primary); }
        .bseas-play-guide-slider { display:flex; align-items:center; gap:8px; flex:1; }
        .bseas-play-guide-slider input[type="range"] { flex:1; -webkit-appearance:none; appearance:none; height:5px; border-radius:3px; background:rgba(0,174,236,0.2); outline:none; cursor:pointer; }
        .bseas-play-guide-slider input[type="range"]::-webkit-slider-thumb { -webkit-appearance:none; appearance:none; width:16px; height:16px; border-radius:50%; background:var(--bseas-primary); cursor:pointer; border:2px solid #fff; box-shadow:0 1px 4px rgba(0,174,236,0.4); }
        .bseas-play-guide-slider input[type="range"]::-moz-range-thumb { width:16px; height:16px; border-radius:50%; background:var(--bseas-primary); cursor:pointer; border:2px solid #fff; box-shadow:0 1px 4px rgba(0,174,236,0.4); }
        .bseas-play-guide-slider input[type="range"]::-moz-range-track { height:5px; border-radius:3px; background:rgba(0,174,236,0.2); }
        .bseas-play-guide-slider span { font-size:12px; color:var(--bseas-text-muted); min-width:32px; text-align:right; }
        .bseas-play-guide-btns { display:flex; gap:10px; justify-content:center; margin-top:16px; }
        .bseas-play-mode-group { display:flex; gap:8px; }
        .bseas-play-mode-option { display:inline-flex; align-items:center; gap:6px; padding:5px 10px; border:1px solid var(--bseas-border); border-radius:6px; font-size:13px; color:var(--bseas-text); background:#fff; cursor:pointer; transition:border-color 0.2s, color 0.2s; }
        .bseas-play-mode-option input { display:none; }
        .bseas-play-mode-option:hover { border-color:var(--bseas-primary); }
        .bseas-play-mode-option.checked { border-color:var(--bseas-primary); color:var(--bseas-primary); }
        /* 样式行的间距由自身 margin 承担：坍缩到 0 高时上下间距随 margin 一起归零，与隐藏状态无缝衔接 */
        #bseas-play-mode-row { margin-bottom:0; }
        #bseas-play-style-rows { margin-top:16px; }
        #bseas-play-style-rows .bseas-play-guide-row:last-child { margin-bottom:0; }
        .bseas-subtitle-item.current-follow { background:rgba(0,174,236,0.1); border-radius:6px; transition:background 0.3s ease; }
        .bseas-opinion-chart { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:14px; margin:14px 0; padding:16px; background:var(--bseas-bg-card); border:1px solid var(--bseas-border); border-radius:var(--bseas-radius-md); }
        .bseas-opinion-chart svg { width:106px; height:106px; flex-shrink:0; }
        .bseas-opinion-chart .bseas-opinion-chart-center { font-size:12px; font-weight:600; fill:var(--bseas-text-dim); }
        .bseas-opinion-chart .bseas-opinion-chart-center-value { font-size:14px; font-weight:700; fill:var(--bseas-text); }
        /* 图例固定单行：按现有分组数等分列宽（1~3 列），组之间不换行 */
        .bseas-opinion-chart-legend { display:grid; grid-auto-flow:column; grid-auto-columns:minmax(0,1fr); gap:10px 16px; width:100%; }
        .bseas-opinion-chart-group { display:flex; flex-direction:column; gap:6px; min-width:0; }
        .bseas-opinion-chart-group-head { display:grid; grid-template-columns:auto 1fr auto; align-items:center; column-gap:6px; padding:0 0 5px; font-size:12px; font-weight:600; color:var(--bseas-text); border-bottom:1px dashed var(--bseas-border); }
        .bseas-opinion-chart-group-head::before { content:''; width:10px; height:10px; border-radius:3px; background:var(--g-c); flex-shrink:0; }
        .bseas-opinion-chart-group-total { font-weight:600; color:var(--bseas-text-dim); white-space:nowrap; }
        /* 立场行：左列名称在本列内换行，右列占比始终固定在第一行；用三列网格避免 flex 把名称挤成单列 */
        .bseas-opinion-chart-item { display:grid; grid-template-columns:auto 1fr auto; align-items:start; column-gap:8px; row-gap:2px; font-size:11px; line-height:1.4; color:var(--bseas-text-dim); min-width:0; }
        .bseas-opinion-chart-item > span:nth-child(2) { grid-column:2; min-width:0; overflow-wrap:anywhere; word-break:break-all; }
        .bseas-opinion-chart-dot { grid-row:1 / span 2; width:10px; height:10px; border-radius:3px; flex-shrink:0; margin-top:2px; }
        .bseas-opinion-chart-value { grid-column:3; grid-row:1; font-weight:600; color:var(--bseas-text); white-space:nowrap; flex-shrink:0; }
        .bseas-opinion-chart-error { display:flex; align-items:center; gap:6px; margin:14px 0; padding:10px 14px; font-size:13px; color:var(--bseas-warning-text); background:var(--bseas-warning-bg); border:1px solid var(--bseas-warning-border); border-radius:var(--bseas-radius-sm); }
        .bseas-fix-spinner { margin-top:14px; color:#f59e0b; font-size:13px; display:flex; align-items:center; gap:6px; }
        .bseas-lang-modal { max-width:400px; }
        .bseas-lang-body { padding:16px 20px 8px; }
        .bseas-lang-desc { font-size:13.5px; color:var(--bseas-text); line-height:1.6; margin-bottom:12px; }
        /* 逻辑导图：根节点为实心主色胶囊，一级分支按配色区分，子节点沿同一分支色向右展开 */
        .bseas-mindmap { margin:14px 0; border:1px solid var(--bseas-border); border-radius:var(--bseas-radius-md); background:#fbfdff; overflow:hidden; }
        /* 淡入动画只在最终渲染时触发一次：流式阶段每次刷新都会重建节点，若始终带动画会反复重播而闪烁 */
        .bseas-mindmap.is-final { animation:bseas-fadein 0.3s ease; }
        .bseas-mindmap-head { display:flex; align-items:center; gap:7px; padding:8px 12px 8px 14px; font-size:12px; font-weight:600; color:var(--bseas-text-dim); background:rgba(0,174,236,0.05); border-bottom:1px solid rgba(0,174,236,0.12); }
        .bseas-mindmap-head svg { width:14px; height:14px; fill:var(--bseas-primary); flex-shrink:0; }
        .bseas-mindmap-head > span { flex:1; letter-spacing:0.2px; }
        .bseas-mindmap-head > .bseas-mm-status { flex:none; font-weight:500; letter-spacing:0; color:var(--bseas-text-muted); }
        /* 生成中的占位骨架：尺寸固定，流式刷新时不跳动 */
        .bseas-mm-pending { display:flex; align-items:center; gap:8px; padding:20px 16px 20px; }
        .bseas-mm-pending span { display:block; height:10px; border-radius:5px; background:rgba(0,174,236,0.10); }
        .bseas-mm-pending span:nth-child(1) { width:32%; }
        .bseas-mm-pending span:nth-child(2) { width:24%; }
        .bseas-mm-pending span:nth-child(3) { width:16%; }
        .bseas-mm-text { min-width:0; white-space:normal; overflow-wrap:anywhere; word-break:break-word; line-height:1.35; }
        .bseas-mm-tree { padding:14px 16px 16px; --mm-c-soft:rgba(0,174,236,0.4); }
        /* 根节点（导图标题）与其下的一级节点之间留出间隔，分支连接线向上穿过间隔与根节点相接 */
        .bseas-mm-tree > .bseas-mm-kids { margin-top:14px; }
        .bseas-mm-tree > .bseas-mm-kids::before { top:-14px; }
        .bseas-mm-root { display:inline-flex; align-items:center; max-width:100%; box-sizing:border-box; min-height:28px; padding:6px 14px; border-radius:999px; background:linear-gradient(135deg,#00AEEC,#0096cf); color:#fff; font-size:13.5px; font-weight:700; box-shadow:0 4px 12px rgba(0,174,236,0.28); }
        .bseas-mm-kids { position:relative; margin-left:10px; padding-left:18px; }
        .bseas-mm-kids::before { content:''; position:absolute; left:0; top:0; bottom:17px; width:1.5px; border-radius:1px; background:var(--mm-c-soft); }
        .bseas-mm-item { position:relative; padding:3px 0 3px 18px; }
        .bseas-mm-item::before { content:''; position:absolute; left:0; top:17px; width:18px; height:1.5px; border-radius:1px; background:var(--mm-c-soft); }
        .bseas-mm-label { display:inline-flex; align-items:flex-start; gap:7px; max-width:100%; box-sizing:border-box; min-height:28px; padding:5px 10px; border-radius:8px; font-size:13px; color:var(--bseas-text); }
        .bseas-mm-label .bseas-mm-dot { margin-top:4px; }
        .bseas-mm-label.lv1 { background:var(--mm-c-tint); font-weight:600; }
        .bseas-mm-label.lv2, .bseas-mm-label.lv3 { padding:5px 6px 5px 8px; font-weight:500; color:#334155; }
        .bseas-mm-dot { width:7px; height:7px; border-radius:50%; background:var(--mm-c); flex-shrink:0; }
        .bseas-mm-label.lv2 .bseas-mm-dot, .bseas-mm-label.lv3 .bseas-mm-dot { width:5px; height:5px; opacity:0.75; }
        /* 单链导图：编号步骤纵向排列，以竖线串联体现递进 */
        .bseas-mm-flow { position:relative; padding:12px 16px 16px; }
        /* 竖线连接首末两个序号圆心：上端 = 上内边距 12 + 步骤内边距 4 + 圆半径 10 */
        .bseas-mm-flow::before { content:''; position:absolute; left:25.25px; top:26px; bottom:30px; width:1.5px; border-radius:1px; background:rgba(0,174,236,0.3); }
        .bseas-mm-step { position:relative; display:flex; align-items:center; gap:10px; padding:4px 0; }
        .bseas-mm-num { position:relative; z-index:1; flex-shrink:0; width:20px; height:20px; border-radius:50%; background:var(--bseas-primary); color:#fff; font-size:11px; font-weight:700; display:inline-flex; align-items:center; justify-content:center; box-shadow:0 0 0 3px #fbfdff; }
        .bseas-mm-step-text { flex:1; min-width:0; padding:7px 12px; box-sizing:border-box; background:#fff; border:1px solid var(--bseas-border); border-radius:10px; font-size:13.5px; font-weight:500; color:var(--bseas-text); box-shadow:0 1px 3px rgba(0,0,0,0.05); overflow-wrap:anywhere; word-break:break-word; line-height:1.35; }
        .bseas-mm-step:last-child .bseas-mm-step-text { border-color:rgba(0,174,236,0.45); background:rgba(0,174,236,0.06); }
        .bseas-mm-error { margin:12px 16px 0; font-size:12.5px; color:var(--bseas-warning-text); }
        .bseas-mm-raw { margin:8px 16px 14px; padding:10px 12px; background:#f8fafc; border:1px solid var(--bseas-border); border-radius:var(--bseas-radius-sm); font-size:12px; line-height:1.6; white-space:pre-wrap; word-break:break-word; color:var(--bseas-text); }
        .bseas-jump-btn { position:absolute; top:50%; right:10px; transform:translateY(-50%); width:26px; height:26px; border:none; border-radius:8px; background:#f1f5f9; color:var(--bseas-text-dim); cursor:pointer; display:flex; align-items:center; justify-content:center; transition:background 0.2s, color 0.2s; z-index:2; }
        .bseas-jump-btn:hover { background:var(--bseas-primary); color:#ffffff; }
        .bseas-jump-btn svg { width:14px; height:14px; fill:currentColor; }
        .bseas-subtitle-item.jump-flash { background:rgba(0,174,236,0.12); border-color:var(--bseas-primary); }
        .bseas-search-clear { position:absolute; right:10px; top:50%; transform:translateY(-50%); cursor:pointer; color:var(--bseas-text-muted); display:none; align-items:center; justify-content:center; width:20px; height:20px; border-radius:50%; }
        .bseas-search-clear:hover { background:rgba(0,0,0,0.08); color:var(--bseas-text); }
        .bseas-search-icon { position:absolute; left:12px; top:50%; transform:translateY(-50%); color:var(--bseas-text-muted); pointer-events:none; display:flex; }
        .bseas-ext-links { display:flex; gap:8px; justify-content:center; align-items:center; flex-wrap:wrap; margin-bottom:14px; }
        .bseas-ext-link { display:inline-flex; align-items:center; gap:5px; padding:5px 12px; border-radius:8px; text-decoration:none; font-size:12px; font-weight:500; transition:all 0.2s; color:var(--bseas-text-dim); background:var(--bseas-bg-card); border:1px solid var(--bseas-border); }
        .bseas-ext-link:hover { color:var(--bseas-text); border-color:#cbd5e1; transform:translateY(-1px); box-shadow:0 2px 6px rgba(0,0,0,0.06); text-decoration:none; }
        .bseas-ext-link svg { width:14px; height:14px; fill:currentColor; flex-shrink:0; }
        .bseas-api-warning { background:var(--bseas-warning-bg); border:1px solid var(--bseas-warning-border); border-radius:var(--bseas-radius-md); padding:10px 16px; margin:8px 10px 0; display:flex; align-items:center; gap:10px; animation:bseas-shake 0.5s ease; }
        .bseas-api-warning-icon { display:flex; align-items:center; flex-shrink:0; }
        .bseas-api-warning-icon svg { width:18px; height:18px; stroke:#d97706; }
        .bseas-api-warning-text { flex:1; font-size:13px; color:var(--bseas-warning-text); font-weight:600; }
        .bseas-api-warning-btn { background:#e0a800; color:white; border:none; border-radius:var(--bseas-radius-sm); padding:6px 12px; font-size:12px; font-weight:600; cursor:pointer; transition:all 0.2s; }
        .bseas-api-warning-btn:hover { background:#c79500; transform:translateY(-1px); }
        .bseas-api-warning-btn:active { transform:translateY(0); }
        .bseas-source-section { border-bottom:1px solid var(--bseas-border); flex-shrink:0; }
        .bseas-sticky-top { z-index:20; flex-shrink:0; margin:0 -22px; background:rgba(255,255,255,0.6); backdrop-filter:blur(24px); -webkit-backdrop-filter:blur(24px); border-bottom:1px solid var(--bseas-border); }
        .bseas-source-header { display:flex; align-items:center; justify-content:space-between; padding:7px 22px; cursor:pointer; user-select:none; transition:background 0.2s; }
        .bseas-source-header:hover { background:rgba(0,0,0,0.02); }
        .bseas-source-label { font-size:13px; font-weight:600; color:var(--bseas-text-dim); }
        .bseas-source-arrow { width:20px; height:20px; display:flex; align-items:center; justify-content:center; transition:transform 0.3s cubic-bezier(0.4,0,0.2,1); color:var(--bseas-text-dim); }
        .bseas-source-arrow svg { width:16px; height:16px; fill:currentColor; }
        .bseas-source-arrow.collapsed { transform:rotate(-90deg); }
        .bseas-collapse { display:grid; grid-template-rows:0fr; transition:grid-template-rows 0.3s var(--ease-out); }
        .bseas-collapse > .bseas-collapse-inner { overflow:hidden; min-height:0; }
        .bseas-collapse.open { grid-template-rows:1fr; }
        .bseas-source-body { padding:4px 22px 14px; display:flex; flex-wrap:wrap; gap:8px; }
        .bseas-source-body.hidden { display:none; }
        .bseas-subtitle-option { padding:6px 14px; background:white; border:1px solid var(--bseas-border); border-radius:20px; color:var(--bseas-text); font-size:13px; font-weight:500; cursor:pointer; transition:all 0.25s cubic-bezier(0.4,0,0.2,1); display:flex; align-items:center; gap:6px; position:relative; overflow:hidden; box-shadow:0 1px 3px rgba(0,0,0,0.04); }
        .bseas-subtitle-del { display:flex; align-items:center; justify-content:center; width:18px; height:18px; border-radius:50%; color:#ef4444; opacity:0.4; transition:all 0.2s; cursor:pointer; margin-left:auto; }
        .bseas-subtitle-del:hover { opacity:1; background:rgba(239,68,68,0.12); }
        .bseas-subtitle-option::before { content:''; position:absolute; top:0; left:0; width:0; height:100%; background:var(--bseas-primary); opacity:0.08; transition:width 0.3s ease; }
        .bseas-subtitle-option:hover { border-color:var(--bseas-primary); transform:translateY(-2px); box-shadow:0 4px 14px rgba(0,174,236,0.15); }
        .bseas-subtitle-option:hover::before { width:100%; }
        .bseas-subtitle-option:active { transform:translateY(0); }
        .bseas-subtitle-option.active { background:var(--bseas-primary); border-color:var(--bseas-primary); color:white; transform:scale(1.02); box-shadow:0 4px 12px rgba(0,174,236,0.25); }
        .bseas-subtitle-option.active::before { display:none; }
        .bseas-tag { font-size:10px; font-weight:700; padding:2px 6px; border-radius:6px; transition:all 0.2s; display:inline-flex; align-items:center; }
        .bseas-tag-check { position:relative; top:-1px; }
        .bseas-subtitle-option:not(.active) .bseas-tag.ai { background:rgba(0,174,236,0.1); color:var(--bseas-primary); }
        .bseas-subtitle-option:not(.active) .bseas-tag.cc { background:rgba(16,185,129,0.1); color:#10b981; }
        .bseas-subtitle-option.active .bseas-tag { background:rgba(255,255,255,0.2); color:white; }
        .bseas-subtitle-option.active .bseas-subtitle-del { color:#fff; opacity:0.65; }
        .bseas-subtitle-option.active .bseas-subtitle-del:hover { opacity:1; background:rgba(255,255,255,0.18); }
        .bseas-tabs { display:flex; margin:11px 22px 11px; gap:4px; flex-shrink:0; }
        .bseas-tabs.hidden { display:none; }
        .bseas-tab { flex:1; padding:8px 0; border:none; background:transparent; color:var(--bseas-text-dim); font-size:13.5px; font-weight:600; cursor:pointer; border-radius:var(--bseas-radius-sm); transition:all 0.25s cubic-bezier(0.4,0,0.2,1); text-align:center; position:relative; overflow:hidden; }
        .bseas-tab::before { content:''; position:absolute; bottom:0; left:50%; width:0; height:2px; background:var(--bseas-primary); transition:all 0.3s ease; transform:translateX(-50%); }
        .bseas-tab:hover:not(.active) { color:var(--bseas-text); background:rgba(255,255,255,0.5); }
        .bseas-tab:hover:not(.active)::before { width:60%; }
        .bseas-tab.active { background:white; color:var(--bseas-primary); box-shadow:0 2px 8px rgba(0,0,0,0.06); transform:translateY(-1px); }
        .bseas-tab.active::before { width:80%; }
        .bseas-content { flex:1; min-height:0; padding:0 22px 0; display:flex; flex-direction:column; position:relative; z-index:0; }
        .bseas-tab-body.anim-right { animation:bseas-tab-in-right 0.3s var(--ease-out); }
        .bseas-tab-body.anim-left { animation:bseas-tab-in-left 0.3s var(--ease-out); }
        .bseas-settings-page { animation:bseas-tab-in-right 0.3s var(--ease-out); }
        .bseas-settings-page.back { animation-name:bseas-tab-in-left; }
        #bseas-settings-main.bseas-main-anim { animation:bseas-tab-in-left 0.3s var(--ease-out); }
        .bseas-settings-link-entry { display:flex; align-items:center; justify-content:space-between; padding:13px 16px; background:transparent; border:1px solid var(--bseas-border); border-radius:var(--bseas-radius-md); cursor:pointer; transition:all 0.2s; margin:4px 0 0; }
        .bseas-settings-link-entry:hover { background:rgba(120,120,128,0.06); border-color:rgba(120,120,128,0.2); }
        .bseas-settings-link-entry-label { font-size:13.5px; font-weight:500; color:var(--bseas-text); display:flex; align-items:center; gap:8px; }
        .bseas-settings-link-entry-arrow { color:var(--bseas-text-dim); transition:transform 0.25s var(--ease-out); }
        .bseas-settings-link-entry:hover .bseas-settings-link-entry-arrow { transform:translateX(3px); }
        .bseas-settings-back { display:flex; align-items:center; gap:6px; margin:0 0 12px; padding:8px 12px; background:rgba(120,120,128,0.06); border:1px solid var(--bseas-border); border-radius:var(--bseas-radius-sm); cursor:pointer; font-size:13px; font-weight:500; color:var(--bseas-text-dim); transition:all 0.2s; align-self:flex-start; }
        .bseas-settings-back:hover { color:var(--bseas-text); background:rgba(120,120,128,0.1); }
        .bseas-settings-back svg { width:16px; height:16px; fill:currentColor; }
        .bseas-tab-body::-webkit-scrollbar { width:6px; }
        .bseas-tab-body::-webkit-scrollbar-thumb { background:#cbd5e1; border-radius:4px; transition:background 0.2s; }
        .bseas-tab-body::-webkit-scrollbar-thumb:hover { background:#94a3b8; }
        .bseas-tab-body { flex:1; min-height:0; display:flex; flex-direction:column; padding-top:14px; padding-right:16px; margin-right:-22px; overflow-y:auto; scrollbar-gutter:stable; overscroll-behavior:contain; -webkit-overscroll-behavior:contain; position:relative; }
        .bseas-checkbox-label { display:flex; align-items:center; gap:8px; font-size:14px; font-weight:500; color:var(--bseas-text); cursor:pointer; user-select:none; transition:color 0.2s; }
        .bseas-checkbox-label:hover { color:var(--bseas-primary); }
        .bseas-checkbox-label input[type="checkbox"] { appearance:none; -webkit-appearance:none; width:20px; height:20px; border:1.5px solid #cbd5e1; border-radius:6px; cursor:pointer; margin:0; flex-shrink:0; transition:border-color 0.2s var(--ease-out), background-color 0.2s var(--ease-out), box-shadow 0.2s var(--ease-out); position:relative; background:#fff; outline:none; }
        .bseas-checkbox-label input[type="checkbox"]:hover { border-color:var(--bseas-primary); box-shadow:0 0 0 3px rgba(0,174,236,0.12); }
        .bseas-checkbox-label input[type="checkbox"]:checked { background:var(--bseas-primary); border-color:var(--bseas-primary); background-image:url("data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23ffffff' stroke-width='3.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M20 6L9 17l-5-5'/%3E%3C/svg%3E"); background-repeat:no-repeat; background-position:center; background-size:13px 13px; }
        .bseas-text-controls { display:flex; align-items:center; justify-content:space-between; margin-bottom:14px; padding:10px 14px; background:white; border-radius:var(--bseas-radius-sm); border:1px solid var(--bseas-border); transition:box-shadow 0.2s; }
        .bseas-text-controls:hover { box-shadow:0 2px 8px rgba(0,0,0,0.04); }
        .bseas-text-area { width:100%; flex:1; min-height:200px; background:white; border:1px solid var(--bseas-border); border-radius:var(--bseas-radius-md); padding:16px; color:var(--bseas-text); font-size:14px; line-height:1.7; resize:none; box-sizing:border-box; transition:all 0.2s; }
        .bseas-text-area:focus { outline:none; border-color:var(--bseas-primary); box-shadow:0 0 0 3px rgba(0,174,236,0.1); transform:translateY(-1px); }
        .bseas-loading, .bseas-empty { display:flex; flex-direction:column; align-items:center; justify-content:center; padding:60px 20px; color:var(--bseas-text-dim); font-size:15px; font-weight:500; gap:16px; animation:bseas-slideup 0.3s ease; }
        .bseas-spinner { width:32px; height:32px; border:3px solid rgba(0,174,236,0.15); border-top-color:var(--bseas-primary); border-radius:50%; animation:bseas-spin 0.8s linear infinite; }
        .bseas-search-box { position:relative; margin-bottom:14px; }
        .bseas-search-input { width:100%; padding:10px 32px 10px 36px; background:white; border:1px solid var(--bseas-border); border-radius:var(--bseas-radius-sm); font-size:14px; color:var(--bseas-text); box-sizing:border-box; transition:all 0.2s; }
        .bseas-search-input:focus { outline:none; border-color:var(--bseas-primary); box-shadow:0 0 0 3px rgba(0,174,236,0.1); }
        .bseas-search-count { position:absolute; right:34px; top:50%; transform:translateY(-50%); font-size:12px; color:var(--bseas-text-muted); pointer-events:none; }
        .bseas-stats { display:grid; grid-template-columns:repeat(3,1fr); gap:12px; margin-bottom:16px; }
        .bseas-stat-item { background:white; border:1px solid var(--bseas-border); border-radius:var(--bseas-radius-md); padding:14px 8px; text-align:center; transition:all 0.2s; min-width:0; overflow:hidden; }
        .bseas-stat-item:hover { transform:translateY(-2px); box-shadow:0 4px 12px rgba(0,0,0,0.06); }
        .bseas-stat-label { font-size:12px; font-weight:600; color:var(--bseas-text-dim); margin-bottom:6px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
        .bseas-stat-value { font-size:20px; font-weight:800; color:var(--bseas-text); transition:color 0.2s; }
        .bseas-stat-item.bseas-stat-compact { padding:14px 2px; }
        .bseas-stat-item.bseas-stat-compact .bseas-stat-label { overflow:hidden; text-overflow:clip; white-space:nowrap; }
        .bseas-stat-item:hover .bseas-stat-value { color:var(--bseas-primary); }
        .bseas-subtitle-item { padding:14px 16px; margin-bottom:10px; background:white; border-radius:var(--bseas-radius-md); border:1px solid var(--bseas-border); cursor:pointer; transition:all 0.25s cubic-bezier(0.4,0,0.2,1); display:flex; flex-direction:column; gap:6px; position:relative; overflow:hidden; }
        .bseas-subtitle-item::before { content:''; position:absolute; left:0; top:0; width:3px; height:0; background:var(--bseas-primary); transition:height 0.3s ease; }
        .bseas-subtitle-item:hover { border-color:#cbd5e1; box-shadow:0 4px 12px rgba(0,0,0,0.04); transform:translateY(-1px); }
        .bseas-subtitle-item:hover::before { height:100%; }
        .bseas-subtitle-item:active { transform:translateY(0); }
        .bseas-ts { font-size:12px; color:var(--bseas-primary); font-family:monospace; font-weight:700; background:rgba(0,174,236,0.06); align-self:flex-start; padding:2px 6px; border-radius:4px; transition:all 0.2s; }
        .bseas-subtitle-item:hover .bseas-ts { background:var(--bseas-primary); color:white; }
        .bseas-st { font-size:14.5px; color:var(--bseas-text); line-height:1.6; }
        .bseas-st mark { background:rgba(255,235,59,0.5); color:inherit; border-radius:2px; padding:0; margin:0; }
        .bseas-list-footer { text-align:center; padding:14px; font-size:13px; }
        .bseas-footer-action { color:#00a1d6; text-decoration:underline; cursor:pointer; }
        .bseas-list-end { color:var(--bseas-text-muted); font-size:12px; padding:6px 0; }
        .bseas-ai-big-btn { width:100%; padding:14px; background:var(--bseas-primary); color:white; border:none; border-radius:var(--bseas-radius-md); font-size:15px; font-weight:600; cursor:pointer; margin-bottom:16px; display:flex; align-items:center; justify-content:center; gap:8px; transition:all 0.25s cubic-bezier(0.4,0,0.2,1); box-shadow:0 4px 16px rgba(0,174,236,0.25); position:relative; overflow:hidden; }
        .bseas-ai-big-btn::before { content:''; position:absolute; top:0; left:-100%; width:100%; height:100%; background:linear-gradient(90deg,transparent,rgba(255,255,255,0.2),transparent); transition:left 0.5s ease; }
        .bseas-ai-big-btn:hover:not(:disabled) { background:var(--bseas-primary-hover); transform:translateY(-2px); box-shadow:0 8px 24px rgba(0,174,236,0.35); }
        .bseas-ai-big-btn:hover:not(:disabled)::before { left:100%; }
        .bseas-ai-big-btn:active:not(:disabled) { transform:translateY(0); }
        .bseas-ai-big-btn:disabled { opacity:0.5; cursor:not-allowed; }
        .bseas-retry-btn { position:absolute; top:16px; right:16px; width:32px; height:32px; background:#f1f5f9; border:none; border-radius:8px; cursor:pointer; display:flex; align-items:center; justify-content:center; color:var(--bseas-text-dim); z-index:10; transition:background 0.2s,color 0.2s; }
        .bseas-retry-btn:hover { background:var(--bseas-primary); color:white; }
        .bseas-retry-btn svg { width:16px; height:16px; fill:currentColor; transition:transform 0.4s ease; }
        .bseas-retry-btn:hover svg { transform:rotate(180deg) scale(1.1); }
        .bseas-ai-result { background:white; border-radius:var(--bseas-radius-md); padding:24px; margin-bottom:16px; border:1px solid var(--bseas-border); color:var(--bseas-text); line-height:1.8; font-size:15px; transition:box-shadow 0.2s; }
        .bseas-think { margin:0 0 8px; }
        .bseas-think-head { display:flex; align-items:center; gap:6px; cursor:pointer; padding:2px 0; font-size:13px; color:var(--bseas-text-dim); transition:color 0.2s; user-select:none; }
        .bseas-think-head:hover { color:var(--bseas-text); }
        .bseas-think-chevron { width:12px; height:12px; flex-shrink:0; transition:transform 0.28s var(--ease-out); }
        .bseas-think.open .bseas-think-chevron { transform:rotate(90deg); }
        .bseas-think-label { font-weight:500; }
        .bseas-think-dot { width:6px; height:6px; border-radius:50%; background:var(--bseas-primary); opacity:0; flex-shrink:0; }
        .bseas-think:not(.done) .bseas-think-dot { opacity:1; animation:bseas-think-blink 1.2s ease-in-out infinite; }
        .bseas-think-wrap { display:grid; grid-template-rows:0fr; opacity:0; transition:grid-template-rows 0.3s var(--ease-out), opacity 0.22s ease; }
        .bseas-think.open .bseas-think-wrap { grid-template-rows:1fr; opacity:1; }
        .bseas-think-clip { min-height:0; overflow:hidden; }
        .bseas-think-body { max-height:240px; overflow-y:auto; padding:2px 0 6px 18px; border-left:2px solid var(--bseas-border); color:var(--bseas-text-muted); font-size:13px; line-height:1.75; white-space:pre-wrap; word-break:break-word; }
        @keyframes bseas-think-blink { 0%, 100% { opacity:1; } 50% { opacity:0.2; } }
        .bseas-ai-result.stretch { flex:1; min-height:0; overflow-y:auto; margin-bottom:0; }
        .bseas-ai-result:hover { box-shadow:0 4px 12px rgba(0,0,0,0.04); }
        .bseas-stale-hint { display:flex; align-items:center; gap:6px; font-size:12px; color:var(--bseas-text-muted); margin:0 0 10px; cursor:pointer; user-select:none; }
        .bseas-stale-hint:hover { color:var(--bseas-primary); text-decoration:underline; }
        .bseas-stale-hint svg { width:13px; height:13px; flex-shrink:0; }
        .bseas-markdown h1 { font-size:20px; font-weight:800; margin:24px 0 12px; padding-bottom:10px; border-bottom:1px solid var(--bseas-border); }
        .bseas-markdown h2 { font-size:18px; font-weight:700; margin:20px 0 10px; }
        .bseas-markdown h3 { font-size:16px; font-weight:700; color:var(--bseas-primary); margin:18px 0 8px; }
        .bseas-markdown h4, .bseas-markdown h5, .bseas-markdown h6 { font-size:15px; font-weight:700; color:var(--bseas-text); margin:16px 0 8px; }
        .bseas-markdown p { margin-bottom:14px; font-size:15px; color:#334155; }
        .bseas-markdown ul,.bseas-markdown ol { margin:10px 0 16px; padding-left:24px; }
        .bseas-markdown ul { list-style-type:disc; }
        .bseas-markdown li { margin-bottom:8px; font-size:15px; color:#334155; line-height:1.7; }
        .bseas-markdown strong { color:var(--bseas-text); font-weight:700; }
        .bseas-markdown code { background:#f1f5f9; color:var(--bseas-primary); padding:2px 6px; border-radius:4px; font-size:13.5px; }
        .bseas-markdown blockquote { border-left:4px solid var(--bseas-primary); margin:14px 0; padding:10px 16px; background:#f0f9ff; border-radius:0 var(--bseas-radius-sm) var(--bseas-radius-sm) 0; color:var(--bseas-text-dim); }
        .bseas-markdown hr { border:none; height:1px; background:var(--bseas-border); margin:20px 0; }
        .bseas-ai-time-jump { display:inline-flex; align-items:center; justify-content:center; margin:0 1px 0 4px; padding:0 4px; border:1px solid #edf2f7; border-radius:4px; background:#f8fafc; color:#94a3b8; font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; font-size:10px; font-weight:500; line-height:1.55; letter-spacing:0; white-space:nowrap; cursor:pointer; user-select:none; -webkit-user-select:none; appearance:none; -webkit-appearance:none; vertical-align:middle; position:relative; top:-1.5px; transition:background 0.18s, border-color 0.18s, color 0.18s, transform 0.18s; }
        .bseas-ai-time-jump:hover { background:#f1f5f9; border-color:#e2e8f0; color:#64748b; }
        .bseas-ai-time-jump:active { transform:scale(0.96); }
        .bseas-ai-time-jump:focus-visible { outline:2px solid rgba(148,163,184,0.35); outline-offset:1px; }
        .bseas-sp-box { border-radius:var(--bseas-radius-md); padding:16px 20px; margin-bottom:16px; display:flex; flex-direction:column; gap:10px; }
        .bseas-sp-box.status-found { background:linear-gradient(135deg,#fffef7 0%,#fffbeb 100%); border:1px solid var(--bseas-ad-border); box-shadow:0 4px 12px rgba(245,158,11,0.08); }
        .status-found .bseas-sp-header { flex-wrap:nowrap; gap:10px; }
        .status-found .bseas-sp-title { color:var(--bseas-ad-text); min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .status-found .bseas-sp-cancel { background:#ffffff; color:var(--bseas-ad-text); border:1px solid var(--bseas-ad-border); border-radius:10px; padding:6px 14px; font-size:13px; font-weight:600; cursor:pointer; transition:all 0.25s cubic-bezier(0.4,0,0.2,1); flex-shrink:0; white-space:nowrap; }
        .status-found .bseas-sp-cancel:hover { background:#fef3c7; transform:translateY(-1px); }
        .status-found .bseas-sp-cancel:active { transform:translateY(0) scale(0.98); }
        .status-found .bseas-sp-skip { background:var(--bseas-ad-button); color:white; border:none; border-radius:10px; padding:6px 14px; font-size:13px; font-weight:600; cursor:pointer; transition:all 0.25s cubic-bezier(0.4,0,0.2,1); box-shadow:0 2px 8px rgba(245,158,11,0.3); flex-shrink:0; white-space:nowrap; }
        .status-found .bseas-sp-skip:hover { background:var(--bseas-ad-button-hover); transform:translateY(-1px); box-shadow:0 4px 12px rgba(245,158,11,0.4); }
        .status-found .bseas-sp-skip:active { transform:translateY(0) scale(0.98); }
        .bseas-sp-box.status-none { background:linear-gradient(135deg,#f0fdf4 0%,#dcfce7 100%); border:1px solid #22c55e; box-shadow:0 4px 12px rgba(34,197,94,0.1); box-sizing:border-box; min-height:64px; justify-content:center; }
        .bseas-sp-box.status-err { background:linear-gradient(135deg,#fef2f2 0%,#fee2e2 100%); border:1px solid #ef4444; box-shadow:0 4px 12px rgba(239,68,68,0.1); }
        .bseas-sp-header { display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
        .bseas-sp-icon { width:24px; height:24px; border-radius:50%; display:flex; align-items:center; justify-content:center; font-size:13px; font-weight:bold; flex-shrink:0; }
        .status-none .bseas-sp-icon { background:#22c55e; color:white; box-shadow:0 2px 8px rgba(34,197,94,0.3); }
        .status-err .bseas-sp-icon { background:#ef4444; color:white; box-shadow:0 2px 8px rgba(239,68,68,0.3); }
        .bseas-sp-title { font-size:14px; font-weight:700; flex:1; }
        .status-none .bseas-sp-title { color:#166534; }
        .status-err .bseas-sp-title { color:#991b1b; }
        .bseas-sp-badge { background:white; border:1px solid var(--bseas-ad-border); border-radius:10px; padding:6px 12px; font-family:monospace; font-size:13px; font-weight:700; color:#000000; box-shadow:none; }
        .bseas-sp-action-row { display:flex; align-items:center; gap:10px; margin-left:34px; }
        .bseas-sp-action-row .bseas-sp-badge { flex:1; }
        .bseas-sp-skip { background:var(--bseas-ad-button); color:white; border:none; border-radius:10px; padding:8px 16px; font-size:13px; font-weight:600; cursor:pointer; transition:all 0.25s cubic-bezier(0.4,0,0.2,1); box-shadow:0 2px 8px rgba(245,158,11,0.3); flex-shrink:0; }
        .bseas-sp-skip:hover { background:var(--bseas-ad-button-hover); transform:translateY(-2px) scale(1.02); box-shadow:0 4px 12px rgba(245,158,11,0.4); }
        .bseas-sp-skip:active { transform:translateY(0) scale(0.98); }
        .bseas-sp-hint { font-size:12px; color:#000000; margin-left:34px; }
        .bseas-followup-section { margin-top:24px; background:white; border:1px solid var(--bseas-border); border-radius:var(--bseas-radius-md); padding:16px; transition:box-shadow 0.2s; }
        .bseas-followup-section:hover { box-shadow:0 4px 12px rgba(0,0,0,0.04); }
        .bseas-followup-label { font-size:13px; font-weight:700; color:var(--bseas-primary); margin-bottom:10px; display:flex; align-items:center; gap:6px; }
        .bseas-followup-input { width:100%; background:#f8fafc; border:1px solid var(--bseas-border); border-radius:var(--bseas-radius-sm); padding:12px 14px; color:var(--bseas-text); font-size:14px; margin-bottom:12px; resize:none; height:72px; box-sizing:border-box; transition:all 0.2s; }
        .bseas-followup-input:focus { outline:none; border-color:var(--bseas-primary); background:white; transform:translateY(-1px); box-shadow:0 0 0 3px rgba(0,174,236,0.1); }
        .bseas-followup-btn { width:100%; padding:12px; background:var(--bseas-primary); color:white; border:none; border-radius:var(--bseas-radius-sm); font-size:14px; font-weight:600; cursor:pointer; transition:all 0.2s; }
        .bseas-followup-btn:hover:not(:disabled) { background:var(--bseas-primary-hover); transform:translateY(-1px); }
        .bseas-followup-btn:disabled { opacity:0.5; cursor:not-allowed; }
        .bseas-qa-item { margin-top:16px; padding-top:16px; border-top:1px solid var(--bseas-border); }
        .bseas-qa-q { font-size:14px; font-weight:700; color:var(--bseas-text); margin-bottom:10px; background:#f1f5f9; padding:10px 14px; border-radius:var(--bseas-radius-sm); transition:background 0.2s; display:flex; align-items:flex-start; gap:6px; line-height:1.5; }
        .bseas-qa-q:hover { background:#e2e8f0; }
        .bseas-qa-icon { color:var(--bseas-primary); flex-shrink:0; margin-top:3px; }
        .bseas-qa-a { background:white; border:1px solid var(--bseas-border); border-radius:var(--bseas-radius-md); padding:16px 18px; font-size:14.5px; color:var(--bseas-text); line-height:1.7; transition:box-shadow 0.2s; }
        .bseas-qa-a:hover { box-shadow:0 4px 12px rgba(0,0,0,0.04); }
        .bseas-noapi-box { background:var(--bseas-warning-bg); border:1px solid var(--bseas-warning-border); border-radius:var(--bseas-radius-md); padding:16px; margin-bottom:16px; }
        .bseas-noapi-title { font-size:14px; font-weight:700; color:var(--bseas-warning-text); margin-bottom:8px; display:flex; align-items:center; gap:6px; }
        .bseas-noapi-title svg { width:16px; height:16px; stroke:#d97706; flex-shrink:0; }
        .bseas-noapi-desc { font-size:13px; color:var(--bseas-warning-text); line-height:1.6; margin-bottom:12px; }
        .bseas-settings { padding:8px 0 4px; }
        .bseas-settings-section { margin-bottom:28px; }
        .bseas-settings-section:last-child { margin-bottom:8px; }
        .bseas-settings-section-title { font-size:13px; font-weight:600; color: var(--bseas-text-dim); text-transform: uppercase; letter-spacing: 0.4px; margin: 0 4px 8px 4px; padding-left: 4px; }
        .bseas-settings-card { background: rgba(255,255,255,0.85); border: 1px solid var(--bseas-border); border-radius: var(--bseas-radius-md); overflow: hidden; }
        .bseas-settings-row { padding: 12px 14px; border-bottom: 0.5px solid var(--bseas-border); transition: background 0.2s; }
        .bseas-settings-row:last-child { border-bottom: none; }
        .bseas-settings-row:hover { background: rgba(120,120,128,0.04); }
        .bseas-settings-row.inline { display: flex; align-items: center; gap: 12px; }
        .bseas-settings-row:has(.bseas-settings-row-action:has(.bseas-toggle)) { display: flex; align-items: center; gap: 12px; }
        .bseas-settings-row-content { flex: 1; min-width: 0; }
        .bseas-settings-row-label { font-size:13.5px; font-weight:500; color: var(--bseas-text); margin-bottom:3px; letter-spacing:-0.1px; }
        .bseas-settings-row-desc { font-size:12px; color: var(--bseas-text-muted); line-height:1.45; }
        .bseas-settings-row-action { flex-shrink: 0; }
        .bseas-settings-row-action select,
        .bseas-settings-row-action input { min-width: 120px; max-width: 160px; }
        .bseas-settings-stack-label { display:block; font-size:13.5px; font-weight:500; color: var(--bseas-text); margin-bottom:6px; letter-spacing:-0.1px; }
        .bseas-settings-hint { font-size:11.5px; color: var(--bseas-text-muted); margin-top:6px; line-height:1.45; }
        .bseas-size-inputs { display:flex; align-items:center; gap:8px; }
        .bseas-size-inputs .bseas-settings-input { flex:1; min-width:0; width:auto; }
        .bseas-size-x { flex-shrink:0; color:var(--bseas-text-dim); font-size:13px; }
        .bseas-inline-link { margin-left:6px; color:var(--bseas-primary); cursor:pointer; }
        .bseas-inline-link:hover { text-decoration:underline; }
        .bseas-settings-input {
            width:100%; padding:10px 12px;
            background: rgba(120,120,128,0.06);
            border: 1px solid var(--bseas-border); border-radius: var(--bseas-radius-sm);
            font-size:13.5px; color: var(--bseas-text);
            box-sizing: border-box; transition: border-color 0.2s var(--ease-out), box-shadow 0.2s var(--ease-out), background-color 0.2s var(--ease-out);
        }
        .bseas-settings-input:focus { outline: none; border-color: var(--bseas-primary); background: white; box-shadow: 0 0 0 3px rgba(0,174,236,0.12); }
        input[type=number].bseas-settings-input::-webkit-inner-spin-button,
        input[type=number].bseas-settings-input::-webkit-outer-spin-button { opacity:0; }
        input[type=number].bseas-settings-input:focus::-webkit-inner-spin-button,
        input[type=number].bseas-settings-input:focus::-webkit-outer-spin-button { opacity:1; }
        select.bseas-settings-input { appearance: none; -webkit-appearance: none; background-image: url("data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='%238e8e93'%3E%3Cpath d='M7 10l5 5 5-5z'/%3E%3C/svg%3E"); background-repeat: no-repeat; background-position: right 10px center; padding-right: 30px; cursor: pointer; }
        .bseas-settings-link-row { display:flex; align-items:center; justify-content:space-between; padding: 10px 14px; }
        .bseas-settings-link-row a { font-size:12px; color: var(--bseas-primary); text-decoration: none; font-weight:500; }
        .bseas-settings-link-row a:hover { text-decoration: underline; }

        .bseas-toggle { position: relative; display: inline-block; width: 44px; height: 28px; flex-shrink: 0; vertical-align: middle; }
        .bseas-toggle input { opacity: 0; width: 0; height: 0; position: absolute; }
        .bseas-toggle-slider { position: absolute; inset: 0; background: rgba(120,120,128,0.22); border-radius: 999px; cursor: pointer; transition: background 0.35s var(--ease-out); }
        .bseas-toggle-slider::before { content: ''; position: absolute; width: 24px; height: 24px; left: 2px; top: 2px; background: white; border-radius: 50%; box-shadow: 0 3px 6px rgba(0,0,0,0.18), 0 0 0 0.5px rgba(0,0,0,0.04); transition: transform 0.45s var(--ease-spring), width 0.2s var(--ease-spring); }
        .bseas-toggle:hover .bseas-toggle-slider::before { width: 26px; }
        .bseas-toggle input:checked + .bseas-toggle-slider { background: #34c759; }
        .bseas-toggle input:checked + .bseas-toggle-slider::before { transform: translateX(16px); }
        .bseas-toggle:hover input:checked + .bseas-toggle-slider::before { transform: translateX(14px); }
        .bseas-toggle:active .bseas-toggle-slider::before { width: 26px; }
        .bseas-toggle:active input:checked + .bseas-toggle-slider::before { transform: translateX(14px); }
        .bseas-toggle input:disabled + .bseas-toggle-slider { opacity: 0.45; cursor: default; }
        .bseas-settings-row-action .bseas-toggle { }

        .bseas-password-mask { -webkit-text-security:disc; }
        #bseas-s-verify { font-size:12px; font-weight:500; color:var(--bseas-primary); background:none; border:none; padding:0; cursor:pointer; transition:color 0.2s, opacity 0.2s; }
        #bseas-s-verify:hover:not(:disabled) { color:var(--bseas-primary-hover); }
        #bseas-s-verify:disabled { opacity:0.6; cursor:default; }
        #bseas-s-verify.ok { color:#16a34a; }
        #bseas-s-verify.err { color:#ef4444; }
        .bseas-danger-link { display:inline-block; color: var(--bseas-danger); font-size:12.5px; text-decoration:none; cursor:pointer; transition: text-decoration 0.2s; }
        .bseas-danger-link:hover { text-decoration: underline; }
        #bseas-clear-cache { color: #d97706; }
        #bseas-storage-usage.warn { color: #d97706; font-weight:600; }

        .bseas-author-info { margin-top:20px; padding-top:18px; border-top: 0.5px solid var(--bseas-border); text-align:center; }
        .bseas-author-text { font-size:12px; color: var(--bseas-text-muted); }
        .bseas-author-link { color: var(--bseas-primary); text-decoration:none; font-weight:500; transition: color 0.2s; }
        .bseas-author-link:hover { color: var(--bseas-primary-hover); text-decoration: underline; }
        .bseas-footer {
            padding:14px 22px 18px;
            background: rgba(255,255,255,0.72);
            backdrop-filter: blur(24px);
            -webkit-backdrop-filter: blur(24px);
            border-top: 0.5px solid var(--bseas-border);
            display:flex; gap:10px; flex-direction:column;
            flex-shrink:0;
        }
        .bseas-btn { flex:1; min-width:0; padding:12px 8px; border:0.5px solid var(--bseas-border); border-radius:var(--bseas-radius-md); font-size:13.5px; font-weight:600; cursor:pointer; display:flex; align-items:center; justify-content:center; gap:6px; white-space:nowrap; transition:all 0.25s cubic-bezier(0.4,0,0.2,1); position:relative; overflow:hidden; }
        .bseas-btn svg { width:15px; height:15px; fill:currentColor; flex-shrink:0; }
        #bseas-play-btn svg { width:19px; height:19px; }
        #bseas-download-btn svg { width:17px; height:17px; }
        #bseas-play-btn svg, #bseas-download-btn svg { fill:none; stroke:currentColor; stroke-linecap:round; stroke-linejoin:round; }
        #bseas-play-btn svg { stroke-width:1.9; }
        #bseas-download-btn svg { stroke-width:1.8; }
        .bseas-btn.following { border-color:var(--bseas-primary); color:var(--bseas-primary); box-shadow:0 0 0 2px rgba(0,174,236,0.12); }
        .bseas-opinion-chart-slot { display:none; }
        .bseas-btn::before { content:''; position:absolute; top:0; left:-100%; width:100%; height:100%; background:linear-gradient(90deg,transparent,rgba(255,255,255,0.1),transparent); transition:left 0.5s ease; }
        .bseas-btn:hover:not(:disabled)::before { left:100%; }
        .bseas-btn-primary { background:rgba(0,174,236,0.88); color:white; }
        .bseas-btn-primary:hover:not(:disabled) { background:var(--bseas-primary-hover); transform:translateY(-1px); box-shadow:0 4px 12px rgba(0,174,236,0.2); }
        .bseas-btn-primary:active:not(:disabled) { transform:translateY(0); }
        .bseas-btn-primary:disabled { opacity:0.5; cursor:not-allowed; }
        .bseas-btn-secondary { background:rgba(255,255,255,0.78); color:var(--bseas-text); }
        .bseas-btn-secondary:hover:not(:disabled) { background:rgba(248,250,252,0.9); border-color:#cbd5e1; transform:translateY(-1px); box-shadow:0 2px 8px rgba(0,0,0,0.04); }
        .bseas-btn-secondary:active:not(:disabled) { transform:translateY(0); }
        .bseas-btn-secondary:disabled { opacity:0.5; cursor:not-allowed; }
        .bseas-toast { position:fixed; bottom:80px; left:50%; transform:translateX(-50%) translateY(16px) scale(0.95); background:rgba(15,23,42,0.68); backdrop-filter:blur(8px) saturate(140%); -webkit-backdrop-filter:blur(8px) saturate(140%); color:white; padding:12px 24px; border-radius:12px; font-size:14px; font-weight:500; opacity:0; transition:opacity 0.25s ease,transform 0.25s cubic-bezier(0.16,1,0.3,1); z-index:100050; pointer-events:none; white-space:nowrap; max-width:80vw; border:1px solid rgba(255,255,255,0.1); box-shadow:0 8px 32px rgba(0,0,0,0.12); }
        .bseas-toast.show { opacity:1; transform:translateX(-50%) translateY(0) scale(1); }
        .bseas-toast.success { background:rgba(16,185,129,0.68); }
        .bseas-toast.error { background:rgba(239,68,68,0.68); }
        .bseas-toast.warning { background:rgba(255,193,7,0.68); }
        .bseas-toast.with-action { pointer-events:auto; white-space:normal; display:flex; align-items:center; gap:14px; }
        .bseas-toast-msg { white-space:nowrap; }
        .bseas-toast-action { color:#ffffff; cursor:pointer; text-decoration:underline; font-weight:600; white-space:nowrap; }
        .bseas-toast-action:hover { color:#f1f5f9; }
        .bseas-settings-input:disabled,
        .bseas-settings-row.disabled-setting {
            opacity: 0.45;
            filter: grayscale(60%);
            background-color: #f1f5f9;
            cursor: not-allowed;
        }
        .bseas-disclaimer-link { display:inline-block; color: var(--bseas-primary); font-size:12.5px; text-decoration:none; cursor:pointer; transition: color 0.2s; }
        .bseas-disclaimer-link:hover { color: var(--bseas-primary-hover); text-decoration: underline; }
        .bseas-disclaimer-card { display:flex; align-items:center; justify-content:space-between; margin-top:12px; padding:11px 14px; border:0.5px solid var(--bseas-border); border-radius:var(--bseas-radius-md); background:var(--bseas-bg-card); text-decoration:none; transition:all 0.2s; }
        .bseas-disclaimer-card:hover { border-color:var(--bseas-primary); background:white; }
        .bseas-dc-left { display:flex; align-items:center; gap:8px; font-size:13px; font-weight:500; color:var(--bseas-text); }
        .bseas-dc-left svg { color:var(--bseas-primary); }
        .bseas-dc-arrow { color:var(--bseas-text-dim); transition:all 0.2s; }
        .bseas-disclaimer-card:hover .bseas-dc-arrow { color:var(--bseas-primary); transform:translateX(2px); }
    `);

    // ===================== 6. 全局状态 =====================
    let allSubtitles = [];
    let currentSubtitleData = null;
    let selectedSubtitleId = null;
    let panelVisible = false;
    let currentTab = 'preview';
    let isLoading = false;
    let textShowTimestamps = GM_getValue('bseas_text_show_timestamps', true);
    let downloadShowTimestamps = GM_getValue('bseas_download_show_timestamps', true);
    (function migrateOldTimestampKey() {
        const oldVal = GM_getValue('bseas_show_timestamps', undefined);
        if (oldVal !== undefined) {
            GM_setValue('bseas_text_show_timestamps', oldVal);
            GM_setValue('bseas_download_show_timestamps', oldVal);
            GM_deleteValue('bseas_show_timestamps');
            textShowTimestamps = oldVal;
            downloadShowTimestamps = oldVal;
        }
    })();
    let showPreviewCharsWithTs = false;
    let showRawAIText = false;
    let sourceCollapsed = true;
    let currentVideoKey = null;
    // 同一视频经不同入口打开（稍后再看列表、带 spm_id_from/vd_source 等追踪参数）应共享同一份缓存；
    // 以 bvid / aid 作为视频身份，忽略无关查询参数与锚点；分 P 视频保留 p 参数区分不同分 P
    function normalizeVideoKey(href) {
        const url = String(href || '');
        const p = url.match(/[?&]p=(\d+)/);
        const pTag = p ? ':p' + p[1] : '';
        let m = url.match(/(BV[\w]+)/);
        if (m) return 'bvid:' + m[1] + pTag;
        m = url.match(/[?&](?:aid|oid)=(\d+)/);
        if (m) return 'aid:' + m[1] + pTag;
        m = url.match(/\bav(\d+)/i);
        if (m) return 'aid:' + m[1] + pTag;
        return url;
    }
    let currentAid = null;
    // 字幕拉取重试：仅对网络/接口异常等瞬时失败自动重试，确实无字幕不重试
    let subtitleFetchRetries = 0;
    let subtitleFetchMayRetry = false;
    let hotComments = [];
    let videoPartsInfo = [];
    let allPartsSubtitlesCache = null;
    let isFetchingAllParts = false;
    let aiSummaryCache = {};
    let aiConversationHistory = [];
    let adSegments = [];
    let hasJumpedAds = {};
    let adSkipInterval = null;
    let progressMarkObserver = null;
    let isGeneratingAI = false;
    let autoGenerateTimer = null;
    let currentGenerationId = 0;
    let currentStreamText = '';
    let currentFollowupQ = null;
    let currentFollowupText = '';
    // 当前视频最近一次摘要的思考过程文本，供分析完成后仍可回看
    let lastSummaryReasoning = '';
    let progressMarkInitialized = false;
    let lastAdCheckResult = null;
    let adDetectionNotified = false;
    let latestVersion = null;
    let hasUpdate = false;
    let updateLinkUrl = null;
    let currentAbortController = null;
    let currentGMXHR = null;
    // 思考模式能力登记：off 表示该平台/模型接受关闭思考，on 表示服务端强制思考
    let thinkingCapability = GM_getValue('bseas_thinking_capability', {}) || {};
    function thinkingCapabilityKey() { return `${bseas_platform}|${bseas_model.replace(' (免费)', '')}|${bseas_api_url}`; }
    function thinkingDisableAllowed() { return thinkingCapability[thinkingCapabilityKey()] !== 'on'; }
    function rememberThinkingCapability(state) {
        const key = thinkingCapabilityKey();
        if (thinkingCapability[key] === state) return;
        thinkingCapability[key] = state;
        GM_setValue('bseas_thinking_capability', thinkingCapability);
    }
    // 关闭思考被拒的判定：参数或模型能力类 4xx，且错误信息指向思考相关字段
    function isThinkingParamRejection(status, body) {
        if (status !== 400 && status !== 422) return false;
        return /thinking|reasoning|thought|budget/i.test(String(body || ''));
    }
    let subtitleSearchKeyword = '';
    let expandedSearch = false;
    // 浏览页列表当前已渲染条数（按 PREVIEW_BATCH_SIZE 分批增量追加）
    let previewRenderedCount = 0;
    let _previewChunking = false;
    // 渲染代次：全量重建时递增，用于中止持有过期数据的分帧追加链
    let _previewRenderEpoch = 0;
    // 已渲染条数对应的字幕数据引用：仅同一数据重新渲染（如切换标签页）时保留进度
    let _previewRenderedBody = null;
    let _documentClickHandler = null;
    let _resizeDocHandlers = null;
    let _dragDocHandlers = [];
    let _indicatorFadeTimer = null;

    // ===================== 7. 日志工具 =====================
    function log(...args) { console.log('[BSEAS]', ...args); }

    // ===================== 8. 储存管理 =====================
    function loadCache() {
        const raw = GM_getValue('aiSummaryCache', {});
        const result = {};
        for (const key of Object.keys(raw)) {
            const val = raw[key];
            // 旧版本以完整 URL 作为键，这里归一化为视频身份键；同一视频多条旧记录合并时保留时间戳更新的一条
            const nk = normalizeVideoKey(key);
            // sig 与 reasoning 必须随条目一起保留：丢失 sig 会误判缓存过期，丢失 reasoning 会让思考入口消失
            let entry;
            if (typeof val === 'string') entry = { prompt: '', summary: val, qa: [], reasoning: '', ts: 0, sig: '' };
            else if (val && typeof val === 'object' && typeof val.summary === 'string') {
                entry = { prompt: typeof val.prompt === 'string' ? val.prompt : '', summary: val.summary, qa: Array.isArray(val.qa) ? val.qa : [], reasoning: typeof val.reasoning === 'string' ? val.reasoning : '', ts: typeof val.ts === 'number' ? val.ts : 0, sig: typeof val.sig === 'string' ? val.sig : '' };
            }
            if (!entry) continue;
            const prev = result[nk];
            if (!prev || (entry.ts || 0) >= (prev.ts || 0)) result[nk] = entry;
        }
        return result;
    }
    function getCachedPrompt(videoKey) { const e = aiSummaryCache[videoKey]; return (!e || typeof e === 'string') ? null : (e.prompt || ''); }
    function getCachedSummary(videoKey) { const e = aiSummaryCache[videoKey]; if (!e) return null; return typeof e === 'string' ? e : (e.summary || null); }
    function getCachedQA(videoKey) { const e = aiSummaryCache[videoKey]; return (!e || typeof e === 'string') ? [] : (Array.isArray(e.qa) ? e.qa : []); }
    function getCachedReasoning(videoKey) { const e = aiSummaryCache[videoKey]; return (!e || typeof e === 'string') ? '' : (typeof e.reasoning === 'string' ? e.reasoning : ''); }
    // 影响 AI 返回内容的设置项签名：版本或任一设置变化即视为缓存结果已过时。
    // 仅纳入真正进入提示词或影响输出内容的项；广告自动跳过、禁用 API 等行为开关不改变输出，纳入会引发误报
    function aiOutputSignature() {
        return [
            SCRIPT_VERSION,
            'detail:' + bseas_detail_level,
            'opinion:' + (bseas_opinion_analysis ? 1 : 0),
            'opinionCount:' + bseas_opinion_comments_count,
            'chart:' + (bseas_opinion_chart ? 1 : 0),
            'mindmap:' + (bseas_mindmap ? 1 : 0),
            'aiEval:' + (bseas_ai_evaluation ? 1 : 0),
            'forceEval:' + (bseas_force_eval ? 1 : 0),
            'thinking:' + (bseas_deep_thinking ? 1 : 0),
            'model:' + bseas_platform + '/' + bseas_model
        ].join('|');
    }
    function isCachedSummaryStale(videoKey) {
        const e = aiSummaryCache[videoKey];
        if (!e || typeof e === 'string') return false;
        // 无 sig 的条目为远古格式迁移而来，无从判定，不提示以免误报
        if (!e.sig) return false;
        return e.sig !== aiOutputSignature();
    }
    // 单条缓存保存的思考内容上限，避免单条记录占用过多存储
    const MAX_CACHED_REASONING_CHARS = 24000;
    function setCachedSummary(videoKey, prompt, summary, reasoning) {
        const existing = aiSummaryCache[videoKey];
        const qa = (existing && Array.isArray(existing.qa)) ? existing.qa : [];
        const prevReasoning = (existing && typeof existing === 'object' && typeof existing.reasoning === 'string') ? existing.reasoning : '';
        let reasoningText = reasoning != null ? String(reasoning) : prevReasoning;
        if (reasoningText.length > MAX_CACHED_REASONING_CHARS) reasoningText = reasoningText.slice(0, MAX_CACHED_REASONING_CHARS);
        aiSummaryCache[videoKey] = { prompt, summary, qa, reasoning: reasoningText, sig: aiOutputSignature(), ts: Date.now() };
        GM_setValue('aiSummaryCache', aiSummaryCache);
    }
    function overwriteCachedAdAsNone(videoKey) {
        const entry = aiSummaryCache[videoKey];
        if (!entry) return;
        const summary = typeof entry === 'string' ? entry : entry.summary;
        if (!summary) return;
        let base = cutAdFromSummary(summary).before;
        if (extractAdSegments(base).type === 'has_ad') {
            base = base
                .replace(/\[AD\][ \t]*广告时间[\s\S]{0,80}?\[\d+:\d{2}\s*[-–—~至]\s*\d+:\d{2}\]/g, '')
                .replace(/广告时间[\s\S]{0,80}?\[\d+:\d{2}\s*[-–—~至]\s*\d+:\d{2}\]/g, '')
                .trimEnd();
        }
        const newSummary = base ? (base + '\n\n[AD]广告时间[无]（已取消）') : '[AD]广告时间[无]（已取消）';
        if (typeof entry === 'string') {
            aiSummaryCache[videoKey] = newSummary;
        } else {
            entry.summary = newSummary;
            entry.ts = Date.now();
        }
        GM_setValue('aiSummaryCache', aiSummaryCache);
    }
    function appendCachedQA(videoKey, q, a) {
        const entry = aiSummaryCache[videoKey];
        if (!entry) return;
        if (!Array.isArray(entry.qa)) entry.qa = [];
        entry.qa.push({ q, a });
        entry.ts = Date.now();
        GM_setValue('aiSummaryCache', aiSummaryCache);
    }

    // ===================== 9. 通用工具 =====================
    function formatTime(s) { const m = Math.floor(s / 60), sec = Math.floor(s % 60); return `${m}:${sec.toString().padStart(2,'0')}`; }
    function formatTimeWithMs(s) { const m = Math.floor(s / 60), sec = Math.floor(s % 60), ms = Math.floor((s % 1) * 100); return `${m}:${sec.toString().padStart(2,'0')}.${ms.toString().padStart(2,'0')}`; }
    function formatTimeForSRT(s) { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60), ms = Math.floor((s % 1) * 1000); return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')},${String(ms).padStart(3,'0')}`; }
    function parseTimeInput(str) {
        if (str == null) return null;
        str = String(str).trim();
        if (str === '') return null;
        if (/^\d+(\.\d+)?$/.test(str)) return Math.max(0, parseFloat(str));
        let m = str.match(/^(\d+):(\d{1,2})(?:\.(\d{1,3}))?$/);
        if (m) {
            const min = parseInt(m[1], 10), sec = parseInt(m[2], 10);
            const ms = m[3] ? parseInt(m[3].padEnd(3, '0'), 10) : 0;
            return Math.max(0, min * 60 + sec + ms / 1000);
        }
        m = str.match(/^(\d+):(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?$/);
        if (m) {
            const h = parseInt(m[1], 10), min = parseInt(m[2], 10), sec = parseInt(m[3], 10);
            const ms = m[4] ? parseInt(m[4].padEnd(3, '0'), 10) : 0;
            return Math.max(0, h * 3600 + min * 60 + sec + ms / 1000);
        }
        return null;
    }
    function parseSRT(text) {
        if (!text || typeof text !== 'string') return [];
        const blocks = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim().split(/\n\s*\n/);
        const result = [];
        for (const block of blocks) {
            const lines = block.split('\n').filter(l => l.trim() !== '');
            if (lines.length < 2) continue;
            const timeLine = lines.find(l => l.includes('-->'));
            if (!timeLine) continue;
            const m = timeLine.match(/(\d{1,2}:\d{2}(?::\d{2})?[,.]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?[,.]\d{1,3})/);
            if (!m) continue;
            const parseSRTTime = (t) => {
                const p = t.replace(',', '.').split(':');
                if (p.length === 3) return Number(p[0]) * 3600 + Number(p[1]) * 60 + Number(p[2]);
                return Number(p[0]) * 60 + Number(p[1]);
            };
            const from = parseSRTTime(m[1]);
            const to = parseSRTTime(m[2]);
            const contentStartIdx = lines.indexOf(timeLine) + 1;
            const content = lines.slice(contentStartIdx).join('\n').trim();
            if (content) result.push({ from, to, content });
        }
        return result;
    }
    function buildSRTFromBody(body) {
        if (!Array.isArray(body)) return '';
        return body.map((it, index) => `${index + 1}\n${formatTimeForSRT(it.from)} --> ${formatTimeForSRT(it.to)}\n${it.content || ''}\n`).join('\n');
    }
    function parseAdTime(str) { str = str.trim(); const m = str.match(/^(\d+):(\d{2})$/); return m ? parseInt(m[1]) * 60 + parseInt(m[2]) : null; }
    function formatCommentsForAI() { return hotComments.length ? hotComments.map(c => `“${c.content.length > 200 ? c.content.slice(0,200) + '...' : c.content}” 赞数:${c.like}`).join('\n') : ''; }
    function showToast(msg, type = '', action) {
        let el = document.querySelector('.bseas-toast');
        if (!el) { el = document.createElement('div'); el.className = 'bseas-toast'; document.body.appendChild(el); }
        el.className = 'bseas-toast' + (type ? ' ' + type : '');
        if (action && action.text && typeof action.onClick === 'function') {
            safeSetInnerHTML(el, `<span class="bseas-toast-msg"></span><a class="bseas-toast-action" href="javascript:void(0);">${escapeHtml(action.text)}</a>`);
            el.querySelector('.bseas-toast-msg').textContent = msg;
            const link = el.querySelector('.bseas-toast-action');
            link.onclick = (e) => { e.stopPropagation(); el.classList.remove('show'); action.onClick(); };
            el.classList.add('with-action');
        } else {
            el.textContent = msg;
            el.classList.remove('with-action');
        }
        void el.offsetWidth;
        el.classList.add('show');
        clearTimeout(el._t);
        el._t = setTimeout(() => { el.classList.remove('show'); el.classList.remove('with-action'); }, action && action.duration ? action.duration : 2500);
    }
    function seekToTime(sec) {
        const v = document.querySelector('video');
        if (!v) return;
        const prev = v.currentTime;
        v.currentTime = sec;
        showToast(`跳转到 ${formatTime(sec)}`, 'success', { text: '撤销', duration: 6000, onClick: () => { v.currentTime = prev; showToast(`已返回 ${formatTime(prev)}`, 'success'); } });
    }
    function setLoadingState(loading) { isLoading = loading; document.querySelector('#bseas-refresh-btn')?.classList.toggle('spinning', loading); }
    function getVideoTitle() { const h1 = document.querySelector('h1.video-title'); if (!h1) return ''; return h1.dataset.title || h1.getAttribute('title') || h1.textContent.trim(); }
    function getVideoDescription() { const el = document.querySelector('.desc-info-text'); return el ? el.textContent.trim() : ''; }
    function getVideoTags() { const els = document.querySelectorAll('.video-tag-container .tag-link'); const tags = []; els.forEach(t => { const nameEl = t.querySelector('.tag-name'); const name = nameEl ? nameEl.textContent.trim() : t.textContent.trim(); if (name) tags.push(name); }); return tags; }
    function getUpName() {
        const el = document.querySelector('.up-name');
        if (el) return el.textContent.trim();
        return '';
    }
    function getVideoPartNumber() {
        const url = window.location.href;
        const match = url.match(/[?&]p=(\d+)/);
        return match ? parseInt(match[1], 10) : null;
    }
    function isMultiPartVideo() { return videoPartsInfo.length > 1; }
    function getCurrentPartTitle() {
        const n = getVideoPartNumber() || 1;
        const info = videoPartsInfo.find(p => p.page === n);
        if (info?.part) return info.part;
        const el = document.querySelector('.video-pod__item.active .title-txt') || document.querySelector('.title-txt');
        return el ? el.textContent.trim() : '';
    }
    function getCurrentSubtitleLanguage() {
        return currentSubtitleData?.lan_doc || '';
    }
    function sanitizeFilename(name) { return (name || 'subtitle').replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 100); }
    function compareVersions(v1, v2) {
        const toNum = s => { const n = parseInt(s, 10); return isNaN(n) ? 0 : n; };
        const p1 = v1.split('.').map(toNum), p2 = v2.split('.').map(toNum);
        for (let i = 0; i < Math.max(p1.length, p2.length); i++) {
            const a = p1[i] || 0, b = p2[i] || 0;
            if (a > b) return 1; if (a < b) return -1;
        }
        return 0;
    }
    function versionDiffMeetsThreshold(latest, current) {
        const toNum = s => { const n = parseInt(s, 10); return isNaN(n) ? 0 : n; };
        const p1 = String(latest).split('.').map(toNum);
        const p2 = String(current).split('.').map(toNum);
        const major = (p1[0] || 0) - (p2[0] || 0);
        const minor = (p1[1] || 0) - (p2[1] || 0);
        const patch = (p1[2] || 0) - (p2[2] || 0);
        if (major !== 0 || minor !== 0) return true;
        return patch > 1;
    }

    // ===================== 10. 更新检测 =====================
    let scriptcatCheckResult = null, githubCheckResult = null, scriptcatCheckDone = false, githubCheckDone = false;
    function resolveUpdateAfterChecks() {
        if (!scriptcatCheckDone || !githubCheckDone) return;
        let chosen = null;
        if (githubCheckResult) chosen = { source: 'Github', version: githubCheckResult.version, url: GITHUB_REPO_URL };
        else if (scriptcatCheckResult) chosen = { source: 'ScriptCat', version: scriptcatCheckResult.version, url: SCRIPTCAT_URL };
        if (!chosen) { log('更新检测: 两个来源均未检测成功'); return; }
        if (compareVersions(chosen.version, SCRIPT_VERSION) > 0) {
            latestVersion = chosen.version; updateLinkUrl = chosen.url; hasUpdate = true;
            log(`发现新版本(${chosen.source}):`, latestVersion);
            // 先展示徽章再记录冷却时间：徽章内部会用同一函数复查，若先更新计时会导致复查必然失败
            const remindDue = bseas_update_mode === 'reduced' && shouldShowUpdateReminder(bseas_update_mode, bseas_update_last_prompt_ts, Date.now(), latestVersion, SCRIPT_VERSION, 'panel');
            showUpdateBadgeInPanel();
            if (remindDue) {
                bseas_update_last_prompt_ts = Date.now();
                GM_setValue('bseas_update_last_prompt_ts', bseas_update_last_prompt_ts);
            }
        } else { log(`当前已是最新版本(${chosen.source}):`, SCRIPT_VERSION); }
    }
    const UPDATE_REMINDER_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
    function shouldShowUpdateReminder(mode, lastPromptTs, now, latest, current, scope) {
        if (mode === 'disabled') return false;
        if (scope === 'settings') return true;
        if (mode === 'always') return true;
        if (!versionDiffMeetsThreshold(latest, current)) return false;
        return (now - (lastPromptTs || 0)) >= UPDATE_REMINDER_COOLDOWN_MS;
    }
    function checkForUpdates() {
        GM_xmlhttpRequest({
            method: 'GET', url: 'https://scriptcat.org/zh-CN/script-show-page/6728/version', timeout: 8000,
            onload: function (response) {
                if (response.status === 200) {
                    try {
                        const doc = new DOMParser().parseFromString(response.responseText, 'text/html');
                        const labelNode = doc.evaluate("//*[normalize-space(text())='最新版本']", doc, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
                        if (labelNode) {
                            const container = labelNode.closest('div, li, section');
                            if (container) { const m = container.textContent.match(/\d+\.\d+\.\d+/); if (m) scriptcatCheckResult = { version: m[0] }; }
                        }
                    } catch (e) { log('ScriptCat更新检测解析异常:', e); }
                }
                scriptcatCheckDone = true; resolveUpdateAfterChecks();
            },
            onerror: () => { scriptcatCheckDone = true; resolveUpdateAfterChecks(); },
            ontimeout: () => { scriptcatCheckDone = true; resolveUpdateAfterChecks(); }
        });
        GM_xmlhttpRequest({
            method: 'GET', url: CHANGELOG_RAW_URL, timeout: 8000,
            onload: function (response) {
                if (response.status === 200) { const m = response.responseText.match(/##\s*\[([^\]]+)\]/); if (m && m[1] && /^\d+\.\d+\.\d+[-\w.]*$/.test(m[1].trim())) githubCheckResult = { version: m[1].trim() }; }
                githubCheckDone = true; resolveUpdateAfterChecks();
            },
            onerror: () => { log('更新检测: 网络请求失败'); githubCheckDone = true; resolveUpdateAfterChecks(); },
            ontimeout: () => { log('更新检测: 请求超时'); githubCheckDone = true; resolveUpdateAfterChecks(); }
        });
    }
    function showUpdateBadgeInPanel() {
        if (!shouldShowUpdateReminder(bseas_update_mode, bseas_update_last_prompt_ts, Date.now(), latestVersion, SCRIPT_VERSION, 'panel')) return;
        const hint = document.getElementById('bseas-ad-hint');
        if (!hint || hint.querySelector('.bseas-update-badge')) return;
        const badge = document.createElement('a');
        badge.href = updateLinkUrl || SCRIPTCAT_URL; badge.target = '_blank'; badge.rel = 'noopener noreferrer';
        badge.className = 'bseas-update-badge'; badge.textContent = '新版本 v' + latestVersion;
        if (bseas_update_mode === 'reduced') {
            const close = document.createElement('span');
            close.className = 'bseas-update-badge-close';
            close.title = '7天内不再提醒';
            close.innerHTML = '<svg viewBox="0 0 24 24" width="12" height="12"><path fill="currentColor" d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>';
            close.addEventListener('click', (e) => {
                e.preventDefault(); e.stopPropagation();
                bseas_update_last_prompt_ts = Date.now();
                GM_setValue('bseas_update_last_prompt_ts', bseas_update_last_prompt_ts);
                badge.remove();
                showToast('已关闭，7天内不再提醒', 'success');
            });
            badge.appendChild(close);
        }
        hint.appendChild(badge);
    }
    function getStorageUsageBytes() {
        let totalBytes = 0;
        const keys = GM_listValues();
        for (const k of keys) {
            try { totalBytes += new Blob([JSON.stringify(GM_getValue(k, ''))]).size; } catch (e) {}
        }
        return totalBytes;
    }
    function formatBytes(bytes) {
        if (bytes < 1024) return bytes + ' B';
        if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
        return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
    }
    function updateStorageUsageDisplay() {
        const el = document.getElementById('bseas-storage-usage');
        if (!el) return;
        const bytes = getStorageUsageBytes();
        el.textContent = '已用：' + formatBytes(bytes);
        el.classList.toggle('warn', bytes > 4 * 1024 * 1024);
    }
    function checkStorageSize() {
        const totalBytes = getStorageUsageBytes();
        updateStorageUsageDisplay();
        if (totalBytes <= 5 * 1024 * 1024) return;
        const entries = Object.entries(aiSummaryCache);
        if (entries.length === 0) return;
        entries.sort((a, b) => (a[1].ts || 0) - (b[1].ts || 0));
        const removeCount = Math.floor(entries.length / 2);
        if (removeCount < 1) return;
        for (let i = 0; i < removeCount; i++) delete aiSummaryCache[entries[i][0]];
        GM_setValue('aiSummaryCache', aiSummaryCache);
        showToast(`⚠ 储存空间超限，已自动清理 ${removeCount} 条旧记录`, 'warning');
        const dot = document.querySelector('.bseas-status-dot');
        if (dot) {
            dot.className = 'bseas-status-dot state-red';
            setTimeout(() => updateDotState(), 6000);
        }
        updateStorageUsageDisplay();
    }

    // ===================== 11. 进度条广告标记 =====================
    function waitForElement(selector, callback) {
        const el = document.querySelector(selector);
        if (el) callback(el); else setTimeout(() => waitForElement(selector, callback), 100);
    }
    function createProgressMark(video, progressArea) {
        const existing = document.getElementById('bseas-ad-progress-mark');
        if (existing) existing.remove();
        if (!adSegments || adSegments.length === 0) return;
        const mark = document.createElement('div');
        mark.id = 'bseas-ad-progress-mark';
        mark.style.cssText = `position:absolute;height:100%;background:${AD_MARK_COLOR};z-index:1;pointer-events:none;border-radius:2px;`;
        progressArea.appendChild(mark);
        function updateMarkPosition() {
            const duration = video.duration;
            if (!duration || duration < adSegments[0].end) return;
            const startPct = (adSegments[0].start / duration) * 100;
            const endPct = (adSegments[0].end / duration) * 100;
            mark.style.left = `${startPct}%`;
            mark.style.width = `${endPct - startPct}%`;
        }
        updateMarkPosition();
        video.addEventListener('durationchange', updateMarkPosition);
        video.addEventListener('loadedmetadata', updateMarkPosition);
    }
    function initProgressMark() {
        if (progressMarkInitialized) return;
        progressMarkInitialized = true;
        waitForElement('.bpx-player-video-wrap video', (video) => {
            waitForElement('.bpx-player-progress-area', (progressArea) => {
                createProgressMark(video, progressArea);
                if (progressMarkObserver) progressMarkObserver.disconnect();
                progressMarkObserver = new MutationObserver((mutations) => {
                    // 仅在出现节点新增时查询，避免为纯移除/属性变动触发全量查询
                    if (!mutations.some(m => m.addedNodes && m.addedNodes.length)) return;
                    const newVideo = document.querySelector('.bpx-player-video-wrap video');
                    if (newVideo && newVideo !== video) {
                        progressMarkInitialized = false;
                        if (progressMarkObserver) { progressMarkObserver.disconnect(); progressMarkObserver = null; }
                        initProgressMark();
                    }
                });
                progressMarkObserver.observe(document.body, { childList: true, subtree: true });
            });
        });
    }

    // ===================== 12. Markdown 渲染 =====================
    // 舆论图：AI 输出「舆论图」一行 + JSON 立场数组一行，立场数量（2~6）、名称与情感倾向由 AI 决定，颜色由脚本分配：
    //   舆论图
    //   [{"name":"支持新规","value":25,"sentiment":"正面"},{"name":"质疑数据","value":60,"sentiment":"负面"}]
    // 前端校验后按比例归一化到总和 100，再渲染为环形图
    const OPINION_CHART_TOKEN = '<<<BSEAS_OPINION_CHART>>>';
    // 三个立场色系：正面（绿）、中性（灰）、负面（红）。颜色不由 AI 分配，AI 只标注立场；
    // 整体沿用初版的浅色调，同一色系内由深到浅区分多个立场，占比最大的用最深的颜色
    const OPINION_STANCES = {
        positive: { label: '正面', shades: ['#4fbf7f', '#68cd93', '#84d8a8', '#a0e2bd', '#bcead2', '#d7f2e6'] },
        neutral: { label: '中性', shades: ['#8e9bb0', '#a3aebd', '#b6c0cd', '#c8d0da', '#d9dfe7', '#e8ecf2'] },
        negative: { label: '负面', shades: ['#e8827e', '#f0938f', '#f3a39f', '#f6b5b2', '#f9c8c5', '#fcdad8'] },
    };
    // 环形图与图例的排列顺序
    const OPINION_STANCE_ORDER = ['positive', 'neutral', 'negative'];
    // 立场标注的兼容写法：中文、英文；旧版 color 字段也映射到对应立场（兼容历史缓存）
    const OPINION_STANCE_ALIASES = { '正面': 'positive', '积极': 'positive', positive: 'positive', '中性': 'neutral', '中立': 'neutral', neutral: 'neutral', '负面': 'negative', '消极': 'negative', negative: 'negative' };
    const OPINION_LEGACY_COLOR_STANCE = { green: 'positive', gray: 'neutral', yellow: 'neutral', blue: 'neutral', red: 'negative' };
    const OPINION_MAX_ITEMS = 6;
    // 兼容旧版缓存的三行格式：[positive]:20 / [neutral]:50 / [negative]:30
    const OPINION_CHART_LINE_RE = /^\s*(?:[-*]\s*)?\*{0,2}\s*\[\s*(positive|neutral|negative)\s*\]\s*\*{0,2}\s*[:：]\s*\*{0,2}\s*(\d{1,3})\s*\*{0,2}\s*%?\s*$/i;
    const OPINION_CHART_LEGACY = { positive: { name: '正面', stance: 'positive' }, neutral: { name: '中性', stance: 'neutral' }, negative: { name: '负面', stance: 'negative' } };
    // 「舆论图」标签行：允许标题、引用、列表、加粗等前缀修饰，冒号可有可无
    const OPINION_CHART_LABEL_RE = /^\s*(?:>\s*)?(?:#{1,6}\s*)?(?:[-*]\s+)?(?:\*{0,2}|_{0,2})\s*舆论图\s*(?:\*{0,2}|_{0,2})\s*[:：]?\s*$/;
    // 标签与数组同行：舆论图：[...]
    const OPINION_CHART_INLINE_RE = /^\s*(?:#{1,6}\s*)?(?:[-*]\s+)?(?:\*{0,2}|_{0,2})\s*舆论图\s*(?:\*{0,2}|_{0,2})\s*[:：]\s*\[/;
    // 立场 JSON 数组行（流式未解析完成前先隐藏原文，避免正文闪现原始 JSON）
    const OPINION_CHART_JSON_RE = /^\s*(?:```[a-z]*)?\s*\[\s*\{\s*"name"\s*:[\s\S]*\}\s*\]\s*(?:```)?\s*$/;
    const OPINION_CHART_FIX_PROMPT = '你没有正确输出舆论图（最常见的原因是 name 达到 5 个字及以上，或 sentiment 不是“正面”“中性”“负面”三者之一）。请只输出一行 JSON 数组，严格按以下格式：\n[{"name":"支持新规","value":60,"sentiment":"正面"},{"name":"反对下架","value":40,"sentiment":"负面"}]\n其中 name 必须是 2~4 个中文字，写法为「2 字立场词 + 2 字对象」（如“支持新规”“反对下架”“质疑数据”），达到 5 个字即为错误输出。请把每个过长的名称压缩到 4 个字以内：删掉多余修饰，只保留立场词和二字对象，不要保留原短语，话题细节已在上文说明，无需写进 name。sentiment 为该立场的情感倾向，只能是“正面”“中性”“负面”三者之一，颜色由脚本自动分配，不要输出 color 字段。共 2-6 个立场；value 为正整数且之和等于 100。不要输出任何其他内容。';
    // 中文名称最多 4 个字；达到该字数视为格式错误，触发修正
    const OPINION_NAME_REJECT_LEN = 5;
    // 中文名称：含汉字且不含日文假名、韩文（源语言输出时不套用中文字数规则）
    const OPINION_HAN_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
    const OPINION_KANA_HANGUL_RE = /[\u3040-\u30ff\uac00-\ud7af]/;
    function isChineseOpinionName(name) {
        return OPINION_HAN_RE.test(name) && !OPINION_KANA_HANGUL_RE.test(name);
    }

    // 将一组占比按比例归一化到总和 100；最大余数法保证取整后之和仍精确为 100
    function normalizeOpinionValues(values) {
        const sum = values.reduce((s, v) => s + v, 0);
        if (!(sum > 0)) return null;
        const raw = values.map(v => v * 100 / sum);
        const out = raw.map(Math.floor);
        const order = raw.map((v, i) => ({ i, frac: v - Math.floor(v) })).sort((a, b) => b.frac - a.frac);
        let rest = 100 - out.reduce((s, v) => s + v, 0);
        for (let k = 0; rest > 0 && order.length; k = (k + 1) % order.length, rest--) out[order[k].i]++;
        return out;
    }
    // 校验单个立场对象：名称非空、占比为正数、立场为正面/中性/负面之一（兼容旧版 color 字段）；不做归一化
    function toOpinionItem(it, strict = true) {
        if (!it || typeof it !== 'object') return null;
        const name = String(it.name == null ? '' : it.name).trim();
        const value = parseFloat(it.value);
        if (!name || !isFinite(value) || value <= 0) return null;
        const raw = String(it.sentiment != null ? it.sentiment : (it.stance != null ? it.stance : '')).trim().toLowerCase();
        let stance = OPINION_STANCE_ALIASES[raw] || null;
        if (!stance && it.color != null) stance = OPINION_LEGACY_COLOR_STANCE[String(it.color).toLowerCase().trim()] || null;
        // 展示缓存时缺少立场标注的立场按中性处理，保证图表仍可显示
        if (!stance) { if (strict) return null; stance = 'neutral'; }
        return { name: name.slice(0, 12), value, stance };
    }
    // 校验并规范化立场列表：丢弃非法项、限制最多 6 个、占比归一化，并按立场分配颜色。
    // strict（默认为真）还检查两项格式规则，不满足则返回 null（生成时的校验据此触发修正）；
    // 展示缓存时以 strict=false 调用，只做兜底修正而不报错：
    //   1. 每个立场必须标注正面/中性/负面；2. 中文名称不能达到 5 个字
    // 颜色规则：正面=绿色系、中性=灰色系、负面=红色系；同一色系内占比最大的用最深的颜色，依次变浅。
    // 输出顺序固定为正面、中性、负面，环形图从 12 点钟方向按此顺序顺时针排列
    function sanitizeOpinionItems(list, strict = true) {
        if (!Array.isArray(list)) return null;
        const mapped = list.map(it => toOpinionItem(it, strict));
        // 严格校验时任何一个立场不合规都打回整张图，避免悄悄丢掉一个立场后占比失真
        if (strict && mapped.some(x => !x)) return null;
        const items = mapped.filter(Boolean);
        if (!items.length) return null;
        if (items.length > OPINION_MAX_ITEMS) { items.sort((a, b) => b.value - a.value); items.length = OPINION_MAX_ITEMS; }
        if (strict && items.some(it => isChineseOpinionName(it.name) && it.name.length >= OPINION_NAME_REJECT_LEN)) return null;
        const normalized = normalizeOpinionValues(items.map(it => it.value));
        if (!normalized) return null;
        items.forEach((it, i) => { it.value = normalized[i]; });
        items.sort((a, b) => (OPINION_STANCE_ORDER.indexOf(a.stance) - OPINION_STANCE_ORDER.indexOf(b.stance)) || (b.value - a.value));
        const counters = {};
        items.forEach(it => {
            const shades = OPINION_STANCES[it.stance].shades;
            const idx = Math.min(counters[it.stance] || 0, shades.length - 1);
            counters[it.stance] = idx + 1;
            it.color = shades[idx];
        });
        return items;
    }
    // 从一段文本中提取 JSON 立场数组；整体解析失败时退化为逐个对象解析
    function parseOpinionItemsFromText(text, strict = true) {
        const s = String(text || '');
        const a = s.indexOf('['), b = s.lastIndexOf(']');
        if (a < 0 || b <= a) return null;
        let body = s.slice(a, b + 1).trim();
        // 模型偶尔用单引号输出 JSON，统一替换为双引号
        if (!body.includes('"') && body.includes("'")) body = body.replace(/'/g, '"');
        try {
            const items = sanitizeOpinionItems(JSON.parse(body), strict);
            if (items) return items;
        } catch (e) {}
        const items = [];
        const re = /\{[^{}]*\}/g;
        let m;
        while ((m = re.exec(body))) {
            let obj = null;
            try { obj = JSON.parse(m[0]); } catch (e) {}
            // 单个对象内混用单引号时再尝试一次
            if (!obj && m[0].includes("'")) { try { obj = JSON.parse(m[0].replace(/'/g, '"')); } catch (e) {} }
            if (obj) {
                const one = toOpinionItem(obj, strict);
                if (!one && strict) return null;
                if (one) items.push(one);
            }
        }
        return items.length ? sanitizeOpinionItems(items, strict) : null;
    }
    // 在全文中定位舆论图：优先新格式（标签行 + JSON 数组），其次旧版三行格式
    // 返回 { items, start, end } 或 { items: null, legacyLines: [...] }；未找到返回 null
    function findOpinionChart(lines, strict = true) {
        let inCode = false;
        for (let i = 0; i < lines.length; i++) {
            const t = lines[i].trim();
            if (t.startsWith('```')) { inCode = !inCode; continue; }
            // 代码块内的标签行同样识别：模型可能把舆论图整体包进代码块
            if (!OPINION_CHART_LABEL_RE.test(t)) {
                if (OPINION_CHART_INLINE_RE.test(t)) {
                    const inline = parseOpinionItemsFromText(t, strict);
                    return inline ? { items: inline, start: i, end: i } : { items: null, start: i, end: i };
                }
                continue;
            }
            // 标签行内联了数组
            let hit = t.includes('[') ? parseOpinionItemsFromText(t, strict) : null;
            if (hit) return { items: hit, start: i, end: i };
            let legacyFollows = false;
            for (let j = i + 1; j < Math.min(lines.length, i + 8); j++) {
                // 数组行前可能带有列表符号（如「- [...]」），先剥掉再判断
                const u = lines[j].trim().replace(/^[-*+]\s+(?=\[)/, '');
                if (!u || u.startsWith('```')) continue;
                // 标签下方是旧版三行格式：交给后面的旧格式解析
                if (OPINION_CHART_LINE_RE.test(u)) { legacyFollows = true; break; }
                if (u.startsWith('[')) { hit = parseOpinionItemsFromText(u, strict); return hit ? { items: hit, start: i, end: j } : { items: null, start: i, end: j }; }
                // 遇到下一个板块的标题或分割线仍未出现数组，视为缺失
                if (u.startsWith('#') || /^---+$/.test(u)) break;
            }
            if (legacyFollows) break;
            // 标签之后暂无数组（流式未完成或模型漏输出）
            return { items: null, start: i, end: i };
        }
        // 缺少「舆论图」标签行但出现了立场数组
        for (let i = 0; i < lines.length; i++) {
            if (OPINION_CHART_JSON_RE.test(lines[i])) {
                const hit = parseOpinionItemsFromText(lines[i], strict);
                return hit ? { items: hit, start: i, end: i } : { items: null, start: i, end: i };
            }
        }
        // 旧版三行格式
        const found = {}, idx = [];
        inCode = false;
        for (let i = 0; i < lines.length; i++) {
            const t = lines[i].trim();
            if (t.startsWith('```')) { inCode = !inCode; continue; }
            if (inCode) continue;
            const m = t.match(OPINION_CHART_LINE_RE);
            if (!m) continue;
            const key = m[1].toLowerCase();
            if (Object.prototype.hasOwnProperty.call(found, key)) return null;
            found[key] = parseInt(m[2], 10);
            idx.push(i);
        }
        if (!idx.length) return null;
        if (idx.length !== Object.keys(OPINION_CHART_LEGACY).length) return { items: null, legacyLines: idx };
        const items = sanitizeOpinionItems(Object.keys(OPINION_CHART_LEGACY).map(k => ({ name: OPINION_CHART_LEGACY[k].name, value: found[k], stance: OPINION_CHART_LEGACY[k].stance })));
        return { items, legacyLines: idx };
    }
    function parseOpinionChartValues(text, strict = true) {
        const found = findOpinionChart(String(text || '').replace(/\r\n/g, '\n').split('\n'), strict);
        return found ? found.items : null;
    }
    // 从摘要中剥离舆论图数据并替换为占位符，供 markdown 渲染后挂载图表
    function extractOpinionChart(summary, strict = true) {
        const lines = String(summary || '').replace(/\r\n/g, '\n').split('\n');
        const found = findOpinionChart(lines, strict);
        const drop = new Set();
        if (found) {
            if (found.legacyLines) found.legacyLines.forEach(i => drop.add(i));
            else {
                for (let i = found.start; i <= found.end; i++) drop.add(i);
                // 模型把舆论图包进代码块时，连同首尾围栏一并移除，避免残留空代码块
                const before = (lines[found.start - 1] || '').trim(), after = (lines[found.end + 1] || '').trim();
                if (before.startsWith('```') && after.startsWith('```')) { drop.add(found.start - 1); drop.add(found.end + 1); }
            }
        }
        const kept = [];
        let inserted = false, inCode = false;
        for (let i = 0; i < lines.length; i++) {
            const t = lines[i].trim();
            if (t.startsWith('```')) { inCode = !inCode; if (!drop.has(i)) kept.push(lines[i]); continue; }
            if (drop.has(i) || (!inCode && OPINION_CHART_LINE_RE.test(t))) {
                if (!inserted) { kept.push(OPINION_CHART_TOKEN); inserted = true; }
                continue;
            }
            kept.push(lines[i]);
        }
        return { status: found && found.items ? 'ok' : 'error', data: found ? found.items : null, text: kept.join('\n'), had: inserted };
    }
    // 舆论图应位于舆论分析的结尾、AI评价（若有）之前：
    // 1. 原输出中的舆论图（含格式错误的）位于 AI评价 之前时，修正结果插回原位置；
    // 2. 否则插到「## AI评价」标题及其上方分割线之前；
    // 3. 没有 AI评价 时插到广告行之前，仍没有则放在末尾
    function insertOpinionChartBlock(text, block) {
        const lines = String(text || '').split('\n');
        const isToken = l => l.trim() === OPINION_CHART_TOKEN;
        let evalIdx = -1;
        for (let i = 0; i < lines.length; i++) {
            if (/^#{2,3}\s*AI\s*评价/.test(lines[i].trim())) { evalIdx = i; break; }
        }
        const at = lines.findIndex(isToken);
        if (at >= 0 && (evalIdx < 0 || at < evalIdx)) { lines.splice(at, 1, block); return lines.join('\n'); }
        // 在 idx 之前插入：去掉 idx 上方的连续空行，保证舆论图前后各留一个空行
        const insertBefore = idx => {
            let k = idx;
            while (k > 0 && lines[k - 1].trim() === '') k--;
            const out = lines.slice(0, k).filter(l => !isToken(l));
            if (k > 0) out.push('');
            out.push(block, '');
            for (let i = idx; i < lines.length; i++) if (!isToken(lines[i])) out.push(lines[i]);
            return out.join('\n');
        };
        if (evalIdx >= 0) {
            // 跳过标题上方的空行与分割线，使舆论图留在舆论分析板块内
            let j = evalIdx;
            while (j > 0 && lines[j - 1].trim() === '') j--;
            if (j > 0 && /^-{3,}$/.test(lines[j - 1].trim())) j--;
            return insertBefore(j);
        }
        let idx = -1;
        for (let i = lines.length - 1; i >= 0; i--) {
            const t = lines[i].trim();
            if (t.includes('[AD]') || (t.startsWith('###') && t.includes('广告时间'))) { idx = i; break; }
        }
        if (idx < 0) {
            const body = lines.filter(l => !isToken(l)).join('\n').replace(/\s+$/, '');
            return (body ? body + '\n\n' : '') + block;
        }
        // 广告数据行在标题下方时，插到标题之前
        let h = idx;
        while (h > 0 && lines[h - 1].trim() === '') h--;
        if (h > 0 && /^#{2,3}\s*广告时间/.test(lines[h - 1].trim())) idx = h - 1;
        return insertBefore(idx);
    }
    // 环形图按立场逐段绘制为独立的圆弧路径，分割线为径向短线。
    function buildOpinionChartHtml(data) {
        const R = 42, W = 13;
        // 角度以 12 点钟方向为 0°、顺时针为正
        const polar = (deg, r) => {
            const a = (deg - 90) * Math.PI / 180;
            return [(50 + r * Math.cos(a)).toFixed(3), (50 + r * Math.sin(a)).toFixed(3)];
        };
        let pos = 0;
        const segs = data.map(it => {
            const start = pos * 3.6, sweep = it.value * 3.6;
            pos += it.value;
            const stroke = `fill="none" stroke="${it.color}" stroke-width="${W}"`;
            // 占满整圈时直接画整圆，避免起止点重合的零长度圆弧
            if (it.value >= 100) return `<circle cx="50" cy="50" r="${R}" ${stroke}></circle>`;
            const [x0, y0] = polar(start, R), [x1, y1] = polar(start + sweep, R);
            return `<path d="M ${x0} ${y0} A ${R} ${R} 0 ${sweep > 180 ? 1 : 0} 1 ${x1} ${y1}" ${stroke} stroke-linecap="butt"></path>`;
        }).join('');
        // 相邻扇区之间叠加细白分割线，避免交界处有视觉立体高度感
        // 分割线放在每个可见扇区的起始角度上：零宽扇区不占线段，但其两侧的可见扇区仍需分隔
        const dividers = [];
        if (data.length > 1) {
            pos = 0;
            for (const it of data) {
                if (it.value > 0) {
                    const [x0, y0] = polar(pos * 3.6, R - W / 2), [x1, y1] = polar(pos * 3.6, R + W / 2);
                    dividers.push(`<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="#ffffff" stroke-width="1.6"></line>`);
                }
                pos += it.value;
            }
        }
        // 环形中央显示占比最大的立场倾向（正面/中性/负面）及其合计占比
        const totals = {};
        data.forEach(it => { totals[it.stance] = (totals[it.stance] || 0) + it.value; });
        const topStance = OPINION_STANCE_ORDER.slice().sort((a, b) => (totals[b] || 0) - (totals[a] || 0))[0];
        // 图例按正面、中性、负面分组
        const itemHtml = it => `<div class="bseas-opinion-chart-item"><span class="bseas-opinion-chart-dot" style="background:${it.color};"></span><span>${escapeHtml(it.name)}</span><span class="bseas-opinion-chart-value">${it.value}%</span></div>`;
        const legend = OPINION_STANCE_ORDER.filter(k => totals[k]).map(k => `<div class="bseas-opinion-chart-group"><div class="bseas-opinion-chart-group-head" style="--g-c:${OPINION_STANCES[k].shades[0]}"><span>${OPINION_STANCES[k].label}</span><span class="bseas-opinion-chart-group-total">${totals[k]}%</span></div>${data.filter(it => it.stance === k).map(itemHtml).join('')}</div>`).join('');
        return `<div class="bseas-opinion-chart"><svg viewBox="0 0 100 100" role="img" aria-label="舆论倾向占比">${segs}${dividers.join('')}<text x="50" y="47" text-anchor="middle" class="bseas-opinion-chart-center" style="fill:${OPINION_STANCES[topStance].shades[0]}">${OPINION_STANCES[topStance].label}</text><text x="50" y="62" text-anchor="middle" class="bseas-opinion-chart-center-value">${totals[topStance]}%</text></svg><div class="bseas-opinion-chart-legend">${legend}</div></div>`;
    }
    function mountOpinionChart(el, parsed, streaming) {
        // 仅在 AI 确实输出过舆论图但格式非法时提示错误；从未请求/旧版本缓存不提示
        if (parsed.status !== 'ok' && !parsed.had) return;
        const slot = el.querySelector('.bseas-opinion-chart-slot');
        // 流式阶段数组尚未写完时先不渲染，避免闪现错误提示
        if (parsed.status !== 'ok' && streaming) { if (slot) slot.remove(); return; }
        const html = parsed.status === 'ok'
            ? buildOpinionChartHtml(parsed.data)
            : '<div class="bseas-opinion-chart-error"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"></circle><path d="M12 8v5"></path><path d="M12 16.5v.01"></path></svg>舆论图数据错误</div>';
        if (slot) { slot.insertAdjacentHTML('afterend', html); slot.remove(); }
        else el.insertAdjacentHTML('beforeend', html);
    }

    // 逻辑导图：AI 以 Mermaid mindmap 语法（缩进表示层级）输出，这里只解析其中的纯文本子集并自行渲染，
    // 不加载 mermaid 本体，避免在 B 站页面引入数 MB 的依赖。
    // 摘要中可以出现多张导图（视频总结、AI 评价各一张），每张替换为带序号的占位符，markdown 渲染后再逐张挂载
    const MINDMAP_TOKEN_PREFIX = '<<<BSEAS_MINDMAP:';
    const MINDMAP_TOKEN_RE = /^<<<BSEAS_MINDMAP:(\d+)>>>/;
    const MINDMAP_MAX_COUNT = 4;
    // 导图上方的标题行（与导图卡片自带标题重复，渲染时移除）；允许标题、引用、列表符号、加粗、冒号等修饰
    const MINDMAP_HEAD_RE = /^\s*(?:>\s*)?(?:#{1,6}\s*)?(?:[-*+]\s+)?(?:\*{0,2}|_{0,2})\s*(?:逻辑导图|逻辑思维导图|逻辑图|思维导图)\s*(?:\*{0,2}|_{0,2})\s*[:：]?\s*$/;
    // 一级分支配色：实色圆点、半透明连线、浅色底
    const MINDMAP_PALETTE = [
        { c: '#0ea5e9', soft: 'rgba(14,165,233,0.35)', tint: 'rgba(14,165,233,0.10)' },
        { c: '#10b981', soft: 'rgba(16,185,129,0.35)', tint: 'rgba(16,185,129,0.10)' },
        { c: '#8b5cf6', soft: 'rgba(139,92,246,0.32)', tint: 'rgba(139,92,246,0.10)' },
        { c: '#f59e0b', soft: 'rgba(245,158,11,0.40)', tint: 'rgba(245,158,11,0.12)' },
        { c: '#ec4899', soft: 'rgba(236,72,153,0.32)', tint: 'rgba(236,72,153,0.10)' },
        { c: '#14b8a6', soft: 'rgba(20,184,166,0.35)', tint: 'rgba(20,184,166,0.10)' }
    ];
    const MINDMAP_ICON_SVG = '<svg viewBox="0 0 24 24"><path d="M22 11V3h-7v3H9V3H2v8h7V8h2v10h4v3h7v-8h-7v3h-2V8h2v3h7zM7 9H4V5h3v4zm10 6h3v4h-3v-4zm0-10h3v4h-3V5z"/></svg>';
    // 去掉 mindmap 的形状符号、图标/类名与引号，只保留节点文字（形状前允许带 id 前缀，如 root((核心))）
    function cleanMindmapLabel(t) {
        t = t.replace(/\s*::\s*[\w-]+(\(.*\))?\s*$/, '').trim();
        let m;
        if ((m = t.match(/^(?:[\w-]+)?\(\((.*)\)\)$/))) t = m[1];
        else if ((m = t.match(/^(?:[\w-]+)?\{\{(.*)\}\}$/))) t = m[1];
        else if ((m = t.match(/^(?:[\w-]+)?\(\s*(.*?)\s*\)$/))) t = m[1];
        else if ((m = t.match(/^(?:[\w-]+)?\[\s*(.*?)\s*\]$/))) t = m[1];
        else if ((m = t.match(/^(?:[\w-]+)?\)\)(.*?)\(\($/))) t = m[1];
        else if ((m = t.match(/^(?:[\w-]+)?\)(.*?)\($/))) t = m[1];
        t = t.replace(/^"(.*)"$/, '$1').replace(/[*_]{1,3}/g, '').replace(/\s+/g, ' ').trim();
        return t.slice(0, 40);
    }
    // 解析 mindmap 源码为树：首个节点为根，其余节点按缩进挂到最近的更浅层级下
    function parseMindmapSource(src) {
        const nodes = [];
        let started = false;
        for (const raw of String(src || '').replace(/\r\n/g, '\n').split('\n')) {
            const line = raw.replace(/\t/g, '  ');
            const t = line.trim();
            if (!t) continue;
            if (!started) {
                started = true;
                if (/^mindmap$/i.test(t)) continue;
            }
            const label = cleanMindmapLabel(t);
            if (label) nodes.push({ indent: line.match(/^ */)[0].length, label });
        }
        if (nodes.length < 2) return null;
        const root = { label: nodes[0].label, children: [] };
        const stack = [{ indent: -1, node: root }];
        let depth = 1;
        for (let i = 1; i < nodes.length; i++) {
            while (stack.length > 1 && nodes[i].indent <= stack[stack.length - 1].indent) stack.pop();
            const node = { label: nodes[i].label, children: [] };
            stack[stack.length - 1].node.children.push(node);
            stack.push({ indent: nodes[i].indent, node });
            depth = Math.max(depth, stack.length);
        }
        return { root, count: nodes.length, depth };
    }
    // 在行数组中定位 mindmap 块：优先 ```mermaid 围栏块，其次是未加围栏的 mindmap 起始行。
    // open 表示该块在文本末尾尚未结束（流式仍在写入），由调用方决定是否渲染
    function findMindmap(lines, streaming) {
        let inFence = false, fenceLang = '', buf = [], start = -1;
        // 仅接受 mermaid 围栏，或正文首行即为 mindmap 声明的围栏块
        const isMindmapFence = body => {
            const firstLine = (body.match(/^\s*(\S[^\n]*)/) || [''])[0].trim().toLowerCase();
            return (fenceLang === 'mermaid' || firstLine === 'mindmap') && /^\s*mindmap\b/m.test(body);
        };
        for (let i = 0; i < lines.length; i++) {
            const t = lines[i].trim();
            const fence = t.match(/^(`{3,})\s*([\w-]*)\s*$/);
            if (fence) {
                if (!inFence) { inFence = true; fenceLang = fence[2].toLowerCase(); buf = []; start = i; continue; }
                const body = buf.join('\n');
                inFence = false;
                if (isMindmapFence(body)) return { src: body, start, end: i, fenced: true, open: false };
                buf = [];
                continue;
            }
            if (inFence) { buf.push(lines[i]); continue; }
            if (/^mindmap\s*$/i.test(t)) {
                // 持续收集其后缩进的行；空行后若紧跟非缩进行（如 --- 或下一板块标题）则结束
                let j = i + 1;
                for (; j < lines.length; j++) {
                    const u = lines[j];
                    if (!u.trim()) { if (j + 1 < lines.length && lines[j + 1].trim() && !/^\s/.test(lines[j + 1])) break; continue; }
                    if (!/^\s/.test(u) || /^(`{3,})/.test(u.trim())) break;
                }
                // 块一直延伸到文本末尾：流式阶段视为仍在写入，否则视为已结束
                return { src: lines.slice(i, j).join('\n'), start: i, end: j - 1, fenced: false, open: !!(streaming && j >= lines.length) };
            }
        }
        // 围栏未闭合：流式阶段先按「尚未写完的导图」处理
        // 流式结束后仍未闭合则视为在文末隐式闭合
        if (inFence && isMindmapFence(buf.join('\n'))) return { src: buf.join('\n'), start, end: lines.length - 1, fenced: true, open: !!streaming };
        return null;
    }
    // 从摘要中剥离第一处 mindmap 块并替换为带序号的占位符
    // status：none 未找到 / pending 流式写入中 / ok 解析成功 / error 解析失败
    function extractMindmap(text, streaming, index) {
        const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
        const found = findMindmap(lines, streaming);
        if (!found) return { status: 'none', tree: null, text: lines.join('\n'), had: false, src: '', open: false };
        const tree = parseMindmapSource(found.src);
        const kept = [];
        let tokenAt = -1;
        for (let i = 0; i < lines.length; i++) {
            if (i === found.start) { tokenAt = kept.length; kept.push(MINDMAP_TOKEN_PREFIX + (index || 0) + '>>>'); continue; }
            if (i > found.start && i <= found.end) continue;
            kept.push(lines[i]);
        }
        // 移除紧邻导图上方的「### 逻辑导图」标题行（以及模型多写的列表式标题），避免与卡片标题重复
        for (let k = tokenAt - 1; k >= 0; k--) {
            if (!kept[k].trim()) continue;
            if (!MINDMAP_HEAD_RE.test(kept[k].trim())) break;
            kept.splice(k, 1);
        }
        const src = found.src.trim();
        const status = (found.open && streaming) ? 'pending' : (tree ? 'ok' : 'error');
        return { status, tree: tree || null, text: kept.join('\n'), had: true, src, open: !!found.open };
    }
    // 剥离摘要中的全部 mindmap 块（视频总结与 AI 评价中各可能出现一张）
    function extractMindmaps(text, streaming) {
        const list = [];
        let rest = text;
        for (let i = 0; i < MINDMAP_MAX_COUNT; i++) {
            const r = extractMindmap(rest, streaming, i);
            if (r.status === 'none') break;
            list.push(r);
            rest = r.text;
        }
        return { list, text: rest };
    }
    function isSingleChain(root) {
        let n = root, count = 0;
        while (n) { count++; if (n.children.length > 1) return false; n = n.children[0]; }
        return count >= 3;
    }
    function buildMindmapNodeHtml(node, level, colorIdx) {
        const color = MINDMAP_PALETTE[colorIdx % MINDMAP_PALETTE.length];
        const kids = node.children.length
            ? `<div class="bseas-mm-kids">${node.children.map(c => buildMindmapNodeHtml(c, level + 1, colorIdx)).join('')}</div>`
            : '';
        return `<div class="bseas-mm-item" style="--mm-c:${color.c};--mm-c-soft:${color.soft};--mm-c-tint:${color.tint};"><div class="bseas-mm-label lv${Math.min(level, 3)}"><span class="bseas-mm-dot"></span><span class="bseas-mm-text">${escapeHtml(node.label)}</span></div>${kids}</div>`;
    }
    function buildMindmapTreeHtml(root) {
        const kids = root.children.length
            ? `<div class="bseas-mm-kids">${root.children.map((c, i) => buildMindmapNodeHtml(c, 1, i)).join('')}</div>`
            : '';
        return `<div class="bseas-mm-tree"><div class="bseas-mm-root"><span class="bseas-mm-text">${escapeHtml(root.label)}</span></div>${kids}</div>`;
    }
    // 单链导图：每个节点只有一个子节点，按编号纵向排列以体现单线递进
    function buildMindmapChainHtml(root) {
        const steps = [];
        for (let n = root; n; n = n.children[0]) steps.push(n.label);
        return `<div class="bseas-mm-flow">${steps.map((label, i) => `<div class="bseas-mm-step"><span class="bseas-mm-num">${i + 1}</span><span class="bseas-mm-step-text">${escapeHtml(label)}</span></div>`).join('')}</div>`;
    }
    function buildMindmapHeadHtml(status) {
        return `<div class="bseas-mindmap-head">${MINDMAP_ICON_SVG}<span>逻辑导图</span>${status ? `<span class="bseas-mm-status">${status}</span>` : ''}</div>`;
    }
    // streaming 为真时不带淡入动画
    function buildMindmapHtml(tree, streaming) {
        const chain = isSingleChain(tree.root);
        return `<div class="bseas-mindmap${streaming ? '' : ' is-final'}" data-mode="${chain ? 'chain' : 'tree'}">${buildMindmapHeadHtml()}${chain ? buildMindmapChainHtml(tree.root) : buildMindmapTreeHtml(tree.root)}</div>`;
    }
    // 流式写入中的导图
    function buildMindmapPendingHtml() {
        return `<div class="bseas-mindmap is-pending" data-mode="pending">${buildMindmapHeadHtml('生成中…')}<div class="bseas-mm-pending"><span></span><span></span><span></span></div></div>`;
    }
    function buildMindmapErrorHtml(src) {
        return `<div class="bseas-mindmap is-final" data-mode="error">${buildMindmapHeadHtml()}<div class="bseas-mm-error">导图格式无法解析，以下为原始代码</div><pre class="bseas-mm-raw">${escapeHtml(src)}</pre></div>`;
    }
    // 把各张导图挂到对应的占位符上
    function mountMindmaps(el, list, streaming) {
        el.querySelectorAll('.bseas-mindmap-slot').forEach(slot => {
            const parsed = list[parseInt(slot.getAttribute('data-mm'), 10)] || null;
            if (parsed) {
                let html = '';
                if (parsed.status === 'ok') html = buildMindmapHtml(parsed.tree, streaming);
                else if (parsed.status === 'pending') html = buildMindmapPendingHtml();
                // 流式阶段导图尚未写完或尚未成形时不显示错误提示，等输出结束再提示
                else if (!streaming) html = buildMindmapErrorHtml(parsed.src || '');
                if (html) safeInsertAdjacentHTML(slot, 'afterend', html);
            }
            slot.remove();
        });
    }
    // 将 markdown 渲染到容器：先剥离舆论图/逻辑导图并替换为占位符，按 markdown 渲染后再挂载图表与导图
    function renderAISummaryInto(el, md, streaming) {
        if (!el) return;
        // 展示时不因名称过长或颜色复用而报错（仅做兜底修正）；这两项规则的严格校验只在生成时触发修正
        const chart = extractOpinionChart(md, false);
        const maps = extractMindmaps(chart.text, !!streaming);
        safeSetInnerHTML(el, markdownToHtml(maps.text));
        renderLatex(el, maps.text);
        mountOpinionChart(el, chart, !!streaming);
        mountMindmaps(el, maps.list, !!streaming);
    }
    // 时间跳转标记：AI 在视频总结中以 [t=MM:SS] 标注要点起始时间，此处渲染为灰色时间徽标，点击复用进度跳转
    const JUMP_MARK_RE_SRC = '\\[t=(\\d+)[:：]([0-5]\\d)(?:\\.\\d{1,3})?\\]';
    const INLINE_CODE_OR_JUMP_RE = new RegExp('`([^`]+)`|' + JUMP_MARK_RE_SRC, 'gi');
    function buildJumpMarkHtml(minutes, seconds) {
        const total = parseInt(minutes, 10) * 60 + parseInt(seconds, 10);
        const label = `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
        return `<button type="button" class="bseas-ai-time-jump" data-time="${total}" title="跳转到 ${label}" aria-label="跳转到 ${label}">${label}</button>`;
    }
    function processInline(text) {
        text = escapeHtml(text);
        return text
            .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
            .replace(/\*(.+?)\*/g, '<em>$1</em>')
            // 行内代码与时间跳转标记在同一趟扫描中处理，代码块内的标记保持原样
            .replace(INLINE_CODE_OR_JUMP_RE, (m, code, mm, ss) => code !== undefined ? `<code>${code}</code>` : buildJumpMarkHtml(mm, ss));
    }
    // 视频开头（含 00:00、00:01 等起始时间）与结尾（最后一条字幕起及之后、临近视频结束）不显示时间跳转
    function isForbiddenJumpSeconds(total) {
        if (!Number.isFinite(total)) return true;
        const body = currentSubtitleData?.body;
        if (Array.isArray(body) && body.length) {
            const firstFrom = Number(body[0]?.from);
            const lastFrom = Number(body[body.length - 1]?.from);
            const lastTo = Number(body[body.length - 1]?.to);
            if (Number.isFinite(firstFrom) && total <= Math.max(1, firstFrom + 1)) return true;
            if (Number.isFinite(lastFrom) && total >= lastFrom) return true;
            if (Number.isFinite(lastTo) && total >= lastTo) return true;
        }
        const video = document.querySelector('video');
        const duration = video && Number.isFinite(video.duration) ? video.duration : 0;
        if (duration > 0 && total >= duration - 1) return true;
        return false;
    }
    // 时间跳转标记只允许出现在最深一级局部正文内容：剔除各类标题行、仍有子项的列表项、「整体概述」板块及开头结尾时间点上的标记
    function stripNonLeafJumpMarks(lines) {
        const strip = (s, checkTime) => s.replace(INLINE_CODE_OR_JUMP_RE, (m, code, mm, ss) => {
            if (code !== undefined) return m;
            if (!checkTime) return '';
            const total = parseInt(mm, 10) * 60 + parseInt(ss, 10);
            return isForbiddenJumpSeconds(total) ? '' : m;
        });
        const indentOf = s => s.match(/^[ \t]*/)[0].replace(/\t/g, '    ').length;
        const isList = t => /^[-*][ \t]+/.test(t) || /^\d+\.[ \t]+/.test(t);
        const out = lines.slice();
        let inCode = false;
        let suppressedHeadingLevel = 0;
        for (let i = 0; i < out.length; i++) {
            const t = out[i].trim();
            if (t.startsWith('```')) { inCode = !inCode; continue; }
            if (inCode) continue;
            const heading = t.match(/^(#{1,6})[ \t]+(.*)$/);
            if (heading) {
                const level = heading[1].length;
                if (suppressedHeadingLevel && level <= suppressedHeadingLevel) suppressedHeadingLevel = 0;
                if (/整体概述/.test(heading[2])) suppressedHeadingLevel = level;
                out[i] = strip(out[i], false);
                continue;
            }
            if (suppressedHeadingLevel) { out[i] = strip(out[i], false); continue; }
            if (!isList(t)) { out[i] = strip(out[i], true); continue; }
            const indent = indentOf(out[i]);
            let hasChild = false;
            for (let j = i + 1; j < out.length; j++) {
                const u = out[j].trim();
                if (!u) continue;
                if (u.startsWith('```')) break;
                if (indentOf(out[j]) <= indent) break;
                if (isList(u)) { hasChild = true; break; }
            }
            out[i] = strip(out[i], !hasChild);
        }
        return out;
    }
    function markdownToHtml(md) {
        if (!md) return '';
        md = md.replace(/\r\n/g, '\n');
        const lines = stripNonLeafJumpMarks(md.split('\n'));
        let out = [], stack = [], inCode = false, code = [];
        for (const line of lines) {
            if (line.trim().startsWith('```')) {
                if (inCode) { out.push('<pre><code>' + escapeHtml(code.join('\n')) + '</code></pre>'); code = []; inCode = false; }
                else inCode = true;
                continue;
            }
            if (inCode) { code.push(line); continue; }
            const indent = line.match(/^[ \t]*/)[0].replace(/\t/g, '    ').length;
            const t = line.trim();
            if (!t) continue;
            const mmToken = t.match(MINDMAP_TOKEN_RE);
            if (t === OPINION_CHART_TOKEN || mmToken) {
                // 图表与导图是独立的块级内容：先闭合此前未闭合的列表，避免被包进 <ul>/<ol> 而跟随列表缩进
                while (stack.length) out.push(`</${stack.pop().type}>`);
                out.push(t === OPINION_CHART_TOKEN ? '<div class="bseas-opinion-chart-slot"></div>' : `<div class="bseas-mindmap-slot" data-mm="${mmToken[1]}"></div>`);
                continue;
            }
            if (OPINION_CHART_LINE_RE.test(t)) continue;
            if (OPINION_CHART_JSON_RE.test(t)) continue;
            const ul = t.match(/^[-*][ \t]+(.*)$/), ol = t.match(/^\d+\.[ \t]+(.*)$/);
            if (ul || ol) {
                const type = ul ? 'ul' : 'ol', cnt = processInline(ul ? ul[1] : ol[1]);
                if (!stack.length) { stack.push({ type, indent }); out.push(`<${type}>`); }
                else {
                    const top = stack[stack.length - 1];
                    if (indent > top.indent) { stack.push({ type, indent }); out.push(`<${type}>`); }
                    else if (indent < top.indent) {
                        while (stack.length && stack[stack.length - 1].indent > indent) out.push(`</${stack.pop().type}>`);
                        if (!stack.length || stack[stack.length - 1].indent < indent) { stack.push({ type, indent }); out.push(`<${type}>`); }
                    }
                    else if (top.type !== type) { out.push(`</${stack.pop().type}>`); stack.push({ type, indent }); out.push(`<${type}>`); }
                }
                out.push(`<li>${cnt}</li>`);
                continue;
            }
            while (stack.length) out.push(`</${stack.pop().type}>`);
            if (/^---+$/.test(t)) { out.push('<hr>'); continue; }
            const h = t.match(/^(#{1,6})[ \t]+(.*)$/);
            if (h) { out.push(`<h${h[1].length}>${processInline(h[2])}</h${h[1].length}>`); continue; }
            const bq = t.match(/^>[ \t]*(.*)$/);
            if (bq) { out.push(`<blockquote>${processInline(bq[1])}</blockquote>`); continue; }
            out.push(`<p>${processInline(t)}</p>`);
        }
        if (inCode) { out.push('<pre><code>' + escapeHtml(code.join('\n')) + '</code></pre>'); }
        while (stack.length) out.push(`</${stack.pop().type}>`);
        return out.join('\n');
    }
    function renderMarkdownInto(el, md) {
        safeSetInnerHTML(el, markdownToHtml(md));
        renderLatex(el);
    }

    // ===================== 13. 广告解析与跳过 =====================
    // 广告输出行识别：优先 [AD] 前缀标记，兼容无前缀旧格式；行首严格匹配（剥离列表/引用前缀），避免正文引用"广告时间"造成误伤
    function findAdLineInfos(summary) {
        const lines = summary.split('\n');
        const infos = [];
        for (let i = 0; i < lines.length; i++) {
            const t = lines[i].replace(/^\s*(?:>|[-+*]\s*|\d+[.)]\s*)+/g, '').replace(/[#\s*`]/g, '');
            let m = t.match(/^\[AD\]广告时间\[\s*(?:无|\d+:\d{2}\s*[-–—~至]\s*\d+:\d{2})[^\]]*\]/);
            if (m) { infos.push({ index: i, ad: true, rest: t.slice(m[0].length) }); continue; }
            m = t.match(/^广告时间\[\s*(?:无|\d+:\d{2}\s*[-–—~至]\s*\d+:\d{2})[^\]]*\]/);
            if (m) { infos.push({ index: i, ad: false, rest: t.slice(m[0].length) }); continue; }
            if (t === '[AD]广告时间' || t === '广告时间') infos.push({ index: i, ad: t.startsWith('[AD]'), rest: '' });
        }
        return infos;
    }
    function cutAdFromSummary(summary) {
        const infos = findAdLineInfos(summary).filter(x => x.rest.length <= 20);
        const adOnes = infos.filter(x => x.ad);
        const target = adOnes.length ? adOnes[adOnes.length - 1] : (infos.length ? infos[infos.length - 1] : null);
        if (!target) return { found: false, before: summary.trim() };
        const lines = summary.split('\n');
        let cut = target.index;
        while (cut > 0 && lines[cut - 1].trim() === '') cut--;
        return { found: true, before: lines.slice(0, cut).join('\n').trim() };
    }
    function extractAdSegments(rawSummary) {
        const text = rawSummary.replace(/\*/g, '').replace(/`/g, '').replace(/#/g, ' ');
        const mkTimeRe = pre => new RegExp(pre + '广告时间[\\s\\S]{0,80}?\\[(\\d+:\\d{2})\\s*[-–—~至]\\s*(\\d+:\\d{2})\\]', 'g');
        const mkNoRe = pre => new RegExp(pre + '广告时间[\\s\\S]{0,80}?\\[\\s*无[^\\]]*\\]', 'g');
        const matchAll = re => [...text.matchAll(re)];
        // 判定顺序：[AD]时间段 > [AD]无 > 无前缀时间段 > 无前缀无（避免正文引用的时间格式覆盖 [AD]无 的结论）
        let timeMatches = matchAll(mkTimeRe('\\[AD\\][ \\t]*'));
        if (timeMatches.length === 0) {
            const adNoMatches = matchAll(mkNoRe('\\[AD\\][ \\t]*'));
            if (adNoMatches.length > 0) return { type: 'none', segments: [] };
            timeMatches = matchAll(mkTimeRe(''));
        }
        if (timeMatches.length > 0) {
            const last = timeMatches[timeMatches.length - 1];
            const start = parseAdTime(last[1]), end = parseAdTime(last[2]);
            if (start !== null && end !== null && end > start) return { type: 'has_ad', segments: [{ start, end, startStr: last[1], endStr: last[2] }] };
        }
        if (matchAll(mkNoRe('')).length > 0) return { type: 'none', segments: [] };
        return { type: 'error', segments: [] };
    }
    function stripAdLine(summary) {
        const { found, before } = cutAdFromSummary(summary);
        // 未检测到广告行时不改正文，避免误删正文末尾的合法分割线
        if (!found) return before;
        // 广告行被截断后，其上方用于分隔广告输出的空白行与连续 --- 会失去意义，一并去除
        const lines = before.split('\n');
        let end = lines.length;
        while (end > 0) {
            const t = lines[end - 1].trim();
            if (t === '' || /^-{3,}$/.test(t)) { end--; continue; }
            break;
        }
        return lines.slice(0, end).join('\n').trimEnd();
    }
    function notifyAdDetected() {
        if (adDetectionNotified || !adSegments || adSegments.length === 0) return;
        adDetectionNotified = true;
        const msg = bseas_auto_skip_ad
            ? '检测到视频植入广告，已在进度条标黄显示，并将自动跳过'
            : '检测到视频植入广告，已在进度条标黄显示';
        showToast(msg, 'success');
    }
    function initAdSkipMonitor() {
        if (adSkipInterval) clearInterval(adSkipInterval);
        adSkipInterval = setInterval(() => {
            if (!bseas_auto_skip_ad || !adSegments?.length) return;
            const video = document.querySelector('video');
            if (!video || video.readyState === 0) return;
            const ct = video.currentTime;
            adSegments.forEach((ad, i) => {
                if (ct >= ad.start && ct < ad.end - 0.3) {
                    video.currentTime = ad.end;
                    const key = `${currentVideoKey}-${i}`;
                    if (Date.now() - (hasJumpedAds[key] || 0) > 3000) {
                        showToast('✓ 已自动跳过广告', 'success');
                        hasJumpedAds[key] = Date.now();
                    }
                }
            });
        }, AD_CHECK_INTERVAL_MS);
    }

    // ===================== 14. B站 API =====================
    async function fetchBilibiliSubtitles() {
        const url = window.location.href;
        const bvid = (url.match(/(BV[\w]+)/) || [])[1];
        const page = parseInt((url.match(/[?&]p=(\d+)/) || [, 1])[1]);
        if (!bvid) return [];
        subtitleFetchMayRetry = false;
        try {
            const vr = await fetch(`https://api.bilibili.com/x/web-interface/view?bvid=${bvid}`, { credentials: 'include' });
            const vd = await vr.json();
            if (vd.code !== 0 || !vd.data) { subtitleFetchMayRetry = true; return []; }
            const aid = vd.data.aid, pages = vd.data.pages || [];
            let cid = vd.data.cid;
            if (pages.length >= page) cid = pages[page - 1].cid;
            currentAid = aid;
            videoPartsInfo = pages.map((p, i) => ({ page: p.page || i + 1, cid: p.cid, part: p.part || '' }));
            const pr = await fetch(`https://api.bilibili.com/x/player/wbi/v2?aid=${aid}&cid=${cid}`, { credentials: 'include' });
            const pd = await pr.json();
            if (pd.code !== 0) { subtitleFetchMayRetry = true; return []; }
            // 接口正常但无字幕字段属于确实无字幕，不计入可重试
            if (!pd.data?.subtitle?.subtitles) return [];
            const subs = pd.data.subtitle.subtitles.map((s, i) => ({
                id: s.id || i, lan: s.lan, lan_doc: s.lan_doc, subtitle_url: s.subtitle_url,
                isAI: s.lan.startsWith('ai-'), body: null
            }));
            const isZh = s => /^zh/i.test(s.lan) || /[\u4e00-\u9fa5]/.test(s.lan_doc || '');
            subs.sort((a, b) => {
                const az = isZh(a), bz = isZh(b);
                if (az !== bz) return az ? -1 : 1;
                return 0;
            });
            return subs;
        } catch (e) { return []; }
    }
    async function fetchSubtitleContent(url) {
        try {
            if (url.startsWith('//')) url = 'https:' + url;
            const r = await fetch(url);
            const d = await r.json();
            return d.body || [];
        } catch (e) { subtitleFetchMayRetry = true; return []; }
    }
    async function fetchAllPartsSubtitles() {
        if (!currentAid || videoPartsInfo.length === 0) return [];
        const bvid = (window.location.href.match(/(BV[\w]+)/) || [])[1];
        const cacheKey = `${bvid}_${currentSubtitleData?.lan || 'auto'}`;
        if (allPartsSubtitlesCache && allPartsSubtitlesCache.key === cacheKey) return allPartsSubtitlesCache.data;
        const aid = currentAid;
        const parts = videoPartsInfo.slice();
        const partsFingerprint = parts.map(p => p.cid).join(',');
        const curLan = currentSubtitleData?.lan;
        const isZh = s => /^zh/i.test(s.lan) || /[\u4e00-\u9fa5]/.test(s.lan_doc || '');
        const results = [];
        for (let i = 0; i < parts.length; i++) {
            const p = parts[i];
            showToast(`正在获取全部P字幕（${i + 1}/${parts.length}）：${p.part || 'P' + p.page}`, '', { duration: 60000 });
            let body = [];
            try {
                const pr = await fetch(`https://api.bilibili.com/x/player/wbi/v2?aid=${aid}&cid=${p.cid}`, { credentials: 'include' });
                const pd = await pr.json();
                const subs = (pd.code === 0 && pd.data?.subtitle?.subtitles) ? pd.data.subtitle.subtitles : [];
                let track = curLan ? subs.find(s => s.lan === curLan) : null;
                if (!track) track = subs.find(isZh) || subs[0] || null;
                if (track) body = await fetchSubtitleContent(track.subtitle_url);
            } catch (e) {}
            results.push({ page: p.page, part: p.part, body });
        }
        const snapshotValid = currentAid === aid && videoPartsInfo.map(p => p.cid).join(',') === partsFingerprint;
        if (!snapshotValid) return null;
        allPartsSubtitlesCache = { key: cacheKey, data: results };
        return results;
    }
    async function prefetchAllSubtitleBodies() {
        const targets = allSubtitles.filter(s => s.subtitle_url && !s.body?.length);
        if (targets.length === 0) return;
        await Promise.all(targets.map(async s => {
            if (s.body?.length) return;
            s.body = await fetchSubtitleContent(s.subtitle_url);
        }));
    }
    async function fetchHotComments() {
        let aid = currentAid;
        if (!aid) { try { aid = unsafeWindow.__INITIAL_STATE__?.aid; } catch (e) {} }
        if (!aid) return [];
        try {
            const r = await fetch(`https://api.bilibili.com/x/v2/reply/main?type=1&oid=${aid}&mode=3&next=0&ps=${bseas_opinion_comments_count}`, { credentials: 'include' });
            const d = await r.json();
            if (d.code !== 0 || !d.data?.replies) return [];
            return d.data.replies
                .map(r => ({ content: r.content?.message || '', like: Number(r.like) || 0 }))
                .filter(c => c.content)
                .sort((a, b) => b.like - a.like);
        } catch (e) { return []; }
    }

    // ===================== 15. AI API 调用 =====================
    function abortCurrentRequest() {
        if (currentAbortController) { try { currentAbortController.abort(); } catch (e) {} currentAbortController = null; }
        if (currentGMXHR && typeof currentGMXHR.abort === 'function') { try { currentGMXHR.abort(); } catch (e) {} currentGMXHR = null; }
    }
    function buildAPIRequest(messages, stream, overrides = {}) {
        const reqUrl = overrides.apiUrl !== undefined ? overrides.apiUrl : bseas_api_url;
        const reqKey = overrides.apiKey !== undefined ? overrides.apiKey : bseas_api_key;
        const actualModel = (overrides.model !== undefined ? overrides.model : bseas_model).replace(' (免费)', '');
        const isClaude = reqUrl.includes('anthropic.com');
        const isGemini = reqUrl.includes('generativelanguage.googleapis.com');
        // 深度思考关闭时主动跳过思考阶段以缩短首字延迟；服务端强制思考的模型由失败登记后转为默认请求
        const disableThinking = !bseas_deep_thinking && overrides.thinking !== 'keep' && thinkingDisableAllowed();
        let fetchUrl = reqUrl;
        const safeApiKey = reqKey.replace(/[^\x20-\x7E]/g, '');
        const headers = { 'Content-Type': 'application/json' };
        let bodyData = {};
        let thinkingDisabled = false;
        if (isClaude) {
            headers['x-api-key'] = safeApiKey;
            headers['anthropic-version'] = '2023-06-01';
            if (stream) headers['Accept'] = 'text/event-stream';
            bodyData = { model: actualModel, max_tokens: 8192, messages: messages };
            if (stream) bodyData.stream = true;
        } else if (isGemini) {
            fetchUrl = fetchUrl.replace('{model_name}', actualModel);
            if (stream) {
                if (fetchUrl.includes(':generateContent')) fetchUrl = fetchUrl.replace(':generateContent', ':streamGenerateContent');
                fetchUrl += (fetchUrl.includes('?') ? '&' : '?') + `key=${safeApiKey}&alt=sse`;
            } else {
                fetchUrl += (fetchUrl.includes('?') ? '&' : '?') + `key=${safeApiKey}`;
            }
            bodyData = { contents: messages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })) };
            if (disableThinking) { bodyData.generationConfig = { thinkingConfig: { thinkingBudget: 0 } }; thinkingDisabled = true; }
        } else {
            headers['Authorization'] = `Bearer ${safeApiKey}`;
            if (stream) headers['Accept'] = 'text/event-stream';
            bodyData = { model: actualModel, messages: messages };
            if (stream) bodyData.stream = true;
            if (disableThinking) {
                if (reqUrl.includes('api.openai.com')) bodyData.reasoning_effort = 'none';
                else bodyData.thinking = { type: 'disabled' };
                thinkingDisabled = true;
            }
        }
        return { fetchUrl, headers, bodyData, isClaude, isGemini, thinkingDisabled };
    }
    async function callAPIStream(messages, onChunk, attempt = 0) {
        const req = buildAPIRequest(messages, true);
        const { fetchUrl, headers, bodyData, isClaude, isGemini } = req;
        currentAbortController = new AbortController();
        const resp = await fetch(fetchUrl, { method: 'POST', headers, body: JSON.stringify(bodyData), signal: currentAbortController.signal });
        if (!resp.ok) {
            const rawText = await resp.text().catch(() => '');
            // 关闭思考被拒时登记为强制思考，并以默认参数重发一次
            if (req.thinkingDisabled && attempt === 0 && isThinkingParamRejection(resp.status, rawText)) {
                rememberThinkingCapability('on');
                return callAPIStream(messages, onChunk, 1);
            }
            let apiMsg = '';
            try { const d = JSON.parse(rawText); apiMsg = d?.error?.message || d?.message || ''; } catch (e) {}
            const errMap = { 401:'HTTP 401 (未授权，请检查API Key)', 403:'HTTP 403 (禁止访问)', 404:'HTTP 404 (请核对URL与模型名)', 408:'HTTP 408 (请求超时)', 413:'HTTP 413 (请求体过大)', 429:'HTTP 429 (请求频率过高)', 500:'HTTP 500 (AI服务内部异常)', 502:'HTTP 502 (网关错误)', 503:'HTTP 503 (服务不可用)' };
            throw new Error(errMap[resp.status] || `HTTP ${resp.status}${apiMsg ? '：' + apiMsg.slice(0, 120) : ''}`);
        }
        if (!resp.body) throw new Error('不支持流式响应');
        const reader = resp.body.getReader();
        const dec = new TextDecoder('utf-8');
        let buf = '', full = '', reasoning = '';
        let lastChunkTime = Date.now();
        const idleTimer = setInterval(() => {
            if (Date.now() - lastChunkTime > 90000) { try { reader.cancel('idle timeout'); } catch (e) {} }
        }, 10000);
        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                lastChunkTime = Date.now();
                buf += dec.decode(value, { stream: true });
                const lines = buf.split(/\r?\n/);
                buf = lines.pop() || '';
                for (const line of lines) {
                    const t = line.trim();
                    if (!t || t.startsWith(':')) continue;
                    if (isClaude && t.startsWith('event:')) continue;
                    if (t.startsWith('data:')) {
                        const ds = t.slice(5).trim();
                        if (!isClaude && ds === '[DONE]') return full;
                        try {
                            const d = JSON.parse(ds);
                            let chunk = '', thought = '';
                            if (isGemini) {
                                const parts = d.candidates?.[0]?.content?.parts || [];
                                for (const p of parts) {
                                    if (!p || typeof p.text !== 'string') continue;
                                    if (p.thought) thought += p.text; else chunk += p.text;
                                }
                            } else if (isClaude) {
                                if (d.type === 'content_block_delta') {
                                    if (d.delta?.type === 'thinking_delta') thought = d.delta.thinking || '';
                                    else chunk = d.delta?.text || '';
                                } else if (d.type === 'message_stop') return full;
                            } else {
                                chunk = d.choices?.[0]?.delta?.content || '';
                                thought = d.choices?.[0]?.delta?.reasoning_content || d.choices?.[0]?.delta?.reasoning || '';
                            }
                            if (thought) { reasoning += thought; onChunk(full, reasoning); }
                            if (chunk) { full += chunk; onChunk(full, reasoning); }
                        } catch (e) {}
                    }
                }
            }
        } catch (e) {
            if (e.name === 'AbortError') throw new Error('请求已取消');
            throw e;
        } finally {
            clearInterval(idleTimer);
            currentAbortController = null;
        }
        return full;
    }
    function callAPINoStream(messages, attempt = 0) {
        return new Promise((resolve, reject) => {
            const req = buildAPIRequest(messages, false);
            const { fetchUrl, headers, bodyData, isClaude, isGemini } = req;
            currentGMXHR = GM_xmlhttpRequest({
                method: 'POST', url: fetchUrl, headers, data: JSON.stringify(bodyData), timeout: 60000,
                onload(r) {
                    currentGMXHR = null;
                    if (r.status === 401) return reject(new Error('HTTP 401 (未授权)'));
                    if (r.status === 429) return reject(new Error('HTTP 429 (请求频率过高)'));
                    // 关闭思考被拒时登记为强制思考，并以默认参数重发一次
                    if (req.thinkingDisabled && attempt === 0 && isThinkingParamRejection(r.status, r.responseText)) {
                        rememberThinkingCapability('on');
                        callAPINoStream(messages, 1).then(resolve, reject);
                        return;
                    }
                    try {
                        const d = JSON.parse(r.responseText);
                        if (d.error) return reject(new Error(d.error.message || JSON.stringify(d.error)));
                        let result;
                        if (isClaude) result = d.content?.[0]?.text;
                        else if (isGemini) result = d.candidates?.[0]?.content?.parts?.[0]?.text;
                        else result = d.choices?.[0]?.message?.content;
                        if (!result) return reject(new Error('API返回异常'));
                        resolve(result);
                    } catch (e) { reject(new Error('解析失败')); }
                },
                onerror() { currentGMXHR = null; reject(new Error('网络错误')); },
                ontimeout() { currentGMXHR = null; reject(new Error('请求超时')); }
            });
        });
    }
    // API Key 验证：发送一次最小对话请求，HTTP 2xx 即视为 Key 有效
    function verifyApiKeyOnce(apiKey, apiUrl, model) {
        return new Promise((resolve, reject) => {
            if (!apiKey || !apiUrl) { reject(new Error('缺少 API Key 或 URL')); return; }
            const { fetchUrl, headers, bodyData } = buildAPIRequest([{ role: 'user', content: '请只回复 OK' }], false, { apiKey, apiUrl, model });
            GM_xmlhttpRequest({
                method: 'POST', url: fetchUrl, headers, data: JSON.stringify(bodyData), timeout: 20000,
                onload(r) {
                    if (r.status >= 200 && r.status < 300) resolve();
                    else reject(new Error('HTTP ' + r.status));
                },
                onerror() { reject(new Error('网络错误')); },
                ontimeout() { reject(new Error('请求超时')); }
            });
        });
    }
    function buildFullPrompt(subtitleText, includeFormatRules = true, outputLang) {
        const hasSubtitle = !!subtitleText.trim();
        const adHint = hasSubtitle && subtitleContainsAdKeyword();
        const opinionEnabled = bseas_opinion_analysis;
        const hasComments = opinionEnabled && hotComments.length >= MIN_OPINION_COMMENTS;
        return getAISummaryPrompt({
            hasSubtitle,
            includeFormatRules,
            adHint,
            opinionEnabled,
            hasComments,
            // 舆论图开关只在确实进行舆论分析时才有意义
            chartEnabled: hasComments && bseas_opinion_chart,
            // 导图开关对视频总结和 AI 评价同时生效（无字幕时视频总结不输出，但 AI 评价仍可附导图）
            mindmap: bseas_mindmap,
            outputLang: outputLang || 'source',
            aiEvalEnabled: bseas_ai_evaluation,
            forceEval: bseas_force_eval,
            subtitleText: hasSubtitle ? subtitleText : '',
            commentsText: hasComments ? formatCommentsForAI() : ''
        });
    }
    function buildCorrectSubtitlePrompt() {
        const title = getVideoTitle();
        const desc = getVideoDescription();
        const today = new Date();
        const weekdays = ['日','一','二','三','四','五','六'];
        const dateStr = `${today.getFullYear()}年${today.getMonth()+1}月${today.getDate()}日 星期${weekdays[today.getDay()]}`;
        let ctx = `今天是${dateStr}。\n`;
        if (title) ctx += `视频标题：「${title}」\n`;
        if (desc) ctx += `视频简介：「${desc}」\n`;
        const tags = getVideoTags();
        if (tags.length > 0) ctx += `视频标签：${tags.join(', ')}\n`;
        const upName = getUpName();
        const partNum = getVideoPartNumber();
        const subLang = getCurrentSubtitleLanguage();
        if (upName) ctx += `UP主：「${upName}」\n`;
        if (partNum !== null) ctx += `当前分P：第${partNum}P\n`;
        if (subLang) ctx += `字幕语言：${subLang}\n`;
        const commentsText = hotComments.length > 0 ? formatCommentsForAI() : '';
        if (commentsText) ctx += `\n===== 热门评论（智能排序，可能含黑话/专有名词的正确表述，仅作修正参考）=====\n${commentsText}\n`;
        const curBody = currentSubtitleData?.body || [];
        const curJson = JSON.stringify(curBody.map(it => ({ content: it.content })));
        let otherTracks = '';
        for (const s of allSubtitles) {
            if (s === currentSubtitleData) continue;
            if (!s.body?.length) continue;
            otherTracks += `\n--- 字幕轨道(${s.lan_doc}) ---\n` + s.body.map(it => it.content).join('\n');
        }
        const totalEntries = curBody.length;
        return `你是哔哩哔哩辅助工具的字幕修正模块。请结合视频内容与上下文，修正"当前选中字幕"中的识别错误（错别字、断句、专有名词等），进行推测、润色、优化、修正。
${ctx}
===== 当前选中字幕（JSON 数组，仅含 content 文本）=====
${curJson}
${otherTracks ? '===== 其他字幕轨道（仅作上下文参考，不要修正它们）=====' + otherTracks : ''}

要求：
1. 仅修正每条的 content 文本。
2. 输出数组长度必须严格等于 ${totalEntries} 条，与输入一一对应，严禁合并、拆分、新增或删除任何条目。
3. 即使某条字幕的 content 需要大幅修正，也必须输出对应的一条，不得跳过或合并到相邻条目。
4. 完整输出全部条目，不得遗漏。
5. 直接输出 JSON 数组，格式与输入一致：[{"content":"修正后文本"}]
6. 不要输出任何解释文字，不要用代码块包裹。`;
    }
    function parseCorrectedSubtitleJSON(rawText) {
        if (!rawText || typeof rawText !== 'string') return null;
        let s = rawText.trim();
        const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
        if (fence) s = fence[1].trim();
        let parsed = null;
        try { parsed = JSON.parse(s); }
        catch (e) {
            const arr = s.match(/\[[\s\S]*\]/);
            if (!arr) return null;
            try { parsed = JSON.parse(arr[0]); } catch (e2) { return null; }
        }
        if (!Array.isArray(parsed)) return null;
        const items = parsed.map(it => {
            if (typeof it === 'string') return it ? { content: it } : null;
            if (!it || typeof it !== 'object') return null;
            const content = typeof it.content === 'string' ? it.content : String(it.content == null ? '' : it.content);
            if (!content) return null;
            return { content };
        }).filter(Boolean);
        return items.length > 0 ? items : null;
    }
    function correctedSubtitleKey(videoKey) { return 'bseas_corrected_subtitle_' + videoKey; }
    function userSubsKey(videoKey) { return 'bseas_user_subs_' + videoKey; }
    // 旧版本以完整 URL 作为字幕修正/手动字幕的储存键，启动时把键后缀归一化为视频身份键，避免同一视频多入口互不相通
    function migrateLegacyVideoStorage() {
        const prefixes = ['bseas_corrected_subtitle_', 'bseas_user_subs_'];
        for (const full of GM_listValues()) {
            const pref = prefixes.find(p => full.startsWith(p));
            if (!pref) continue;
            const suffix = full.slice(pref.length);
            const nk = normalizeVideoKey(suffix);
            if (nk === suffix) continue;
            const v = GM_getValue(full, null);
            if (v == null) continue;
            if (GM_getValue(pref + nk, null) == null) GM_setValue(pref + nk, v);
            GM_deleteValue(full);
        }
    }
    function getCorrectedSubtitle(videoKey) {
        if (!videoKey) return null;
        const v = GM_getValue(correctedSubtitleKey(videoKey), null);
        if (!v) return null;
        if (Array.isArray(v)) return { body: v, lanDoc: '', method: 'ai' };
        if (v.body && Array.isArray(v.body)) return { body: v.body, lanDoc: v.lanDoc || '', method: v.method || 'ai' };
        return null;
    }
    function setCorrectedSubtitle(videoKey, body, lanDoc, method) {
        if (!videoKey || !Array.isArray(body)) return;
        GM_setValue(correctedSubtitleKey(videoKey), { body, lanDoc: lanDoc || '', method: method || 'ai' });
    }
    function clearCorrectedSubtitle(videoKey) {
        if (!videoKey) return;
        GM_deleteValue(correctedSubtitleKey(videoKey));
    }
    function getUserSubtitlesList(videoKey) {
        if (!videoKey) return [];
        const v = GM_getValue(userSubsKey(videoKey), null);
        if (!Array.isArray(v)) return [];
        return v;
    }
    function saveUserSubtitleItem(videoKey, body, lanDoc, existingId) {
        if (!videoKey || !Array.isArray(body)) return null;
        const list = getUserSubtitlesList(videoKey);
        if (existingId) {
            const idx = list.findIndex(s => s.id === existingId);
            if (idx >= 0) { list[idx].body = body; list[idx].lanDoc = lanDoc || list[idx].lanDoc; GM_setValue(userSubsKey(videoKey), list); return existingId; }
        }
        let n = 1;
        while (list.some(s => s.id === 'user-' + n)) n++;
        const id = 'user-' + n;
        list.push({ id, lanDoc: lanDoc || ('中文' + n), body, method: 'manual' });
        GM_setValue(userSubsKey(videoKey), list);
        return id;
    }
    function deleteUserSubtitleItem(videoKey, id) {
        if (!videoKey || !id) return;
        const list = getUserSubtitlesList(videoKey).filter(s => s.id !== id);
        GM_setValue(userSubsKey(videoKey), list);
    }
    // 思考过程：与正文同处一个容器，折叠展示；进行中显示「思考中...」，结束后显示「思考完成」
    function createThinkingBlock(reasoning, phase, open) {
        const done = phase === 'done';
        const box = document.createElement('div');
        box.className = 'bseas-think' + (done ? ' done' : '') + (open ? ' open' : '');
        safeSetInnerHTML(box, `<div class="bseas-think-head" role="button" tabindex="0" aria-expanded="${open ? 'true' : 'false'}"><svg class="bseas-think-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg><span class="bseas-think-label">${done ? '思考完成' : '思考中...'}</span><span class="bseas-think-dot"></span></div><div class="bseas-think-wrap"><div class="bseas-think-clip"><div class="bseas-think-body"></div></div></div>`);
        box.querySelector('.bseas-think-body').textContent = reasoning;
        const head = box.querySelector('.bseas-think-head');
        const toggle = () => {
            const next = !box.classList.contains('open');
            box.classList.toggle('open', next);
            head.setAttribute('aria-expanded', next ? 'true' : 'false');
        };
        head.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); toggle(); });
        head.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
        return box;
    }
    // 摘要被其他渲染路径整体重绘后，把思考区重新放回顶部
    function prependThinking(el, reasoningText) {
        if (!el || !reasoningText) return;
        el.insertBefore(createThinkingBlock(reasoningText, 'done', false), el.firstChild);
    }
    // 末尾若只有未写完的 markdown 标记（标题符号、未闭合的加粗符号），流式渲染时先隐去
    function trimPartialMarkdownTail(text) {
        if (!text) return '';
        let t = text.replace(/(^|\n)(#{1,6})[ \t]*$/, '$1');
        const markerCount = (s, m) => s.split(m).length - 1;
        if (markerCount(t, '**') % 2 === 1) t = t.replace(/\*\*[ \t]*$/, '');
        if (markerCount(t, '__') % 2 === 1) t = t.replace(/__[ \t]*$/, '');
        return t;
    }
    function createThrottledRenderer(el, options) {
        options = options || {};
        const shouldRender = options.shouldRender || (() => true);
        const throttleMs = options.throttleMs != null ? options.throttleMs : 80;
        let lastRenderTime = 0;
        let pending = null;
        let timerId = null;
        let targetEl = el;
        let answerEl = null;
        let thinkEl = null;
        let lastText = null;
        let lastReasoning = null;
        // 结构只铺设一次：思考区与正文节点保持稳定，流式刷新只更新其内容
        function bindTarget() {
            if (targetEl.id && !document.body.contains(targetEl)) {
                const fresh = document.getElementById(targetEl.id);
                if (!fresh) return false;
                targetEl = fresh;
                answerEl = null; thinkEl = null; lastText = null; lastReasoning = null;
            } else if (!document.body.contains(targetEl)) return false;
            if (answerEl && answerEl.parentNode === targetEl) return true;
            safeSetInnerHTML(targetEl, '');
            answerEl = document.createElement('div');
            answerEl.className = 'bseas-answer-body';
            targetEl.appendChild(answerEl);
            thinkEl = null; lastText = null; lastReasoning = null;
            return true;
        }
        function doRender(text, reasoning, phase) {
            if (!shouldRender()) return;
            if (!bindTarget()) return;
            if (reasoning) {
                if (!thinkEl) {
                    thinkEl = createThinkingBlock(reasoning, phase, false);
                    targetEl.insertBefore(thinkEl, answerEl);
                    lastReasoning = reasoning;
                } else if (lastReasoning !== reasoning) {
                    const bodyEl = thinkEl.querySelector('.bseas-think-body');
                    const atBottom = bodyEl.scrollHeight - bodyEl.scrollTop - bodyEl.clientHeight < 24;
                    bodyEl.textContent = reasoning;
                    if (atBottom) bodyEl.scrollTop = bodyEl.scrollHeight;
                    lastReasoning = reasoning;
                }
                thinkEl.classList.toggle('done', phase === 'done');
                const label = thinkEl.querySelector('.bseas-think-label');
                const want = phase === 'done' ? '思考完成' : '思考中...';
                if (label.textContent !== want) label.textContent = want;
            } else if (thinkEl) {
                thinkEl.remove();
                thinkEl = null;
                lastReasoning = null;
            }
            if (lastText !== text) {
                // 流式过程中末尾可能只有尚未写完的 markdown 标记，先隐去以免闪出 ## 等符号
                const shownText = phase === 'done' ? text : trimPartialMarkdownTail(text);
                renderAISummaryInto(answerEl, shownText, phase !== 'done');
                lastText = text;
            }
        }
        function flush() {
            timerId = null;
            if (pending === null) return;
            const item = pending;
            pending = null;
            lastRenderTime = Date.now();
            doRender(item.text, item.reasoning, item.phase);
        }
        return {
            update(text, reasoning) {
                pending = { text: text, reasoning: reasoning || '', phase: 'thinking' };
                const now = Date.now();
                const elapsed = now - lastRenderTime;
                if (elapsed >= throttleMs) {
                    lastRenderTime = now;
                    pending = null;
                    doRender(text, reasoning || '', 'thinking');
                } else if (timerId === null) {
                    timerId = setTimeout(flush, throttleMs - elapsed);
                }
            },
            finalize(text, reasoning) {
                if (timerId !== null) { clearTimeout(timerId); timerId = null; }
                pending = null;
                lastRenderTime = Date.now();
                doRender(text, reasoning || '', 'done');
            },
            cancel() {
                if (timerId !== null) { clearTimeout(timerId); timerId = null; }
                pending = null;
            }
        };
    }
    function opinionChartExpected() {
        return bseas_opinion_analysis && bseas_opinion_chart && hotComments.length >= MIN_OPINION_COMMENTS;
    }
    // 格式修正进行中的提示条（广告时间 / 舆论图修正共用）
    function insertFixSpinner(el, text) {
        safeInsertAdjacentHTML(el, 'beforeend', `<div class="bseas-fix-spinner"><div class="bseas-spinner" style="width:14px;height:14px;border-width:2px;"></div>${text}</div>`);
    }
    async function generateAISummaryStream(subtitleText, streamEl, shouldRender, outputLang) {
        const fullPrompt = buildFullPrompt(subtitleText, true, outputLang);
        const messages = [{ role: 'user', content: fullPrompt }];
        const renderer = createThrottledRenderer(streamEl, { shouldRender: shouldRender || (() => true) });
        let reasoningText = '';
        let summary = await callAPIStream(messages, (text, reasoning) => { currentStreamText = text; reasoningText = reasoning || ''; renderer.update(text, reasoningText); });
        renderer.finalize(summary, reasoningText);
        lastSummaryReasoning = reasoningText;
        currentStreamText = '';
        let adCheck = extractAdSegments(summary);
        lastAdCheckResult = adCheck;

        setCachedSummary(currentVideoKey, fullPrompt, summary, reasoningText);
        aiConversationHistory = [{ role: 'user', content: fullPrompt, fullContent: fullPrompt }, { role: 'assistant', content: summary }];
        adSegments = adCheck.segments;
        if (adSegments.length > 0) { initProgressMark(); initAdSkipMonitor(); notifyAdDetected(); }

        if (adCheck.type === 'error') {
            renderAISummaryInto(streamEl, summary);
            insertFixSpinner(streamEl, '格式校验修正中...');
            prependThinking(streamEl, reasoningText);
            messages.push({ role: 'assistant', content: summary });
            messages.push({ role: 'user', content: '你没有正确输出广告时间。请输出一行：有广告输出"[AD]广告时间[MM:SS - MM:SS]"，没广告输出"[AD]广告时间[无]"。只输出这一行，不含其他任何内容。必须在同一行。' });
            try {
                const fix = await callAPINoStream(messages);
                summary = summary + '\n' + fix.trim();
                adCheck = extractAdSegments(summary);
                lastAdCheckResult = adCheck;
                renderAISummaryInto(streamEl, summary);
                prependThinking(streamEl, reasoningText);
                setCachedSummary(currentVideoKey, fullPrompt, summary);
                aiConversationHistory[1].content = summary;
                adSegments = adCheck.segments;
                if (adSegments.length > 0) { initProgressMark(); initAdSkipMonitor(); notifyAdDetected(); }
            } catch (e) {}
        }

        if (opinionChartExpected() && extractOpinionChart(summary).status !== 'ok') {
            renderAISummaryInto(streamEl, summary);
            insertFixSpinner(streamEl, '舆论图格式校验修正中...');
            prependThinking(streamEl, reasoningText);
            messages.push({ role: 'assistant', content: summary });
            messages.push({ role: 'user', content: OPINION_CHART_FIX_PROMPT });
            try {
                const fix = await callAPINoStream(messages);
                // 仅接受规范化后的立场数组，避免把模型的解释性文字写进摘要
                // 先按严格规则解析；修正结果仍不合规时退回宽松解析，保证图表可以显示
                const fixedItems = parseOpinionItemsFromText(fix) || parseOpinionItemsFromText(fix, false);
                if (!fixedItems) return summary;
                const fixedBlock = '舆论图\n' + JSON.stringify(fixedItems.map(it => ({ name: it.name, value: it.value, sentiment: OPINION_STANCES[it.stance].label })));
                // 保留占位符，让修正后的舆论图放回原位置（舆论分析结尾、AI评价之前），而不是移到末尾
                summary = insertOpinionChartBlock(extractOpinionChart(summary).text, fixedBlock);
                renderAISummaryInto(streamEl, summary);
                prependThinking(streamEl, reasoningText);
                setCachedSummary(currentVideoKey, fullPrompt, summary);
                if (aiConversationHistory[1]) aiConversationHistory[1].content = summary;
            } catch (e) {}
        }
        return summary;
    }

    // ===================== 16. 核心工作流 =====================
    async function fetchAllSubtitles(force = false) {
        const vk = normalizeVideoKey(window.location.href);
        if (!force && vk === currentVideoKey && allSubtitles.length > 0) return;
        if (force) {
            abortCurrentRequest();
            currentGenerationId++;
            isGeneratingAI = false;
            currentStreamText = '';
            currentFollowupQ = null;
            currentFollowupText = '';
            lastSummaryReasoning = '';
            if (autoGenerateTimer) { clearTimeout(autoGenerateTimer); autoGenerateTimer = null; }
        }
        currentVideoKey = vk;
        allSubtitles = []; currentSubtitleData = null; selectedSubtitleId = null;
        videoPartsInfo = []; allPartsSubtitlesCache = null;
        adSegments = []; hasJumpedAds = {}; lastAdCheckResult = null; adDetectionNotified = false;
        progressMarkInitialized = false; hotComments = []; subtitleSearchKeyword = ''; previewRenderedCount = 0; expandedSearch = false;
        aiConversationHistory = [];
        const existingMark = document.getElementById('bseas-ad-progress-mark');
        if (existingMark) existingMark.remove();
        setLoadingState(true);
        try {
            allSubtitles = await fetchBilibiliSubtitles();
            appendCorrectedSubtitleOption();
            const commentPromise = bseas_opinion_analysis ? fetchHotComments() : Promise.resolve([]);
            if (allSubtitles.length > 0) await loadSubtitle(allSubtitles[0]);
            hotComments = await commentPromise;
        } catch (e) { subtitleFetchMayRetry = true; }
        setLoadingState(false);
        updateUI(); updateContent();
        maybeRetrySubtitleFetch();
    }
    // 瞬时失败（网络/接口异常）且未取到字幕时自动重试；确实无字幕不重试
    function maybeRetrySubtitleFetch() {
        if (currentSubtitleData?.body?.length || !subtitleFetchMayRetry) { subtitleFetchRetries = 0; return; }
        if (subtitleFetchRetries >= SUBTITLE_FETCH_MAX_RETRIES) return;
        subtitleFetchRetries++;
        setLoadingState(true);
        setTimeout(() => { if (currentVideoKey) fetchAllSubtitles(true); }, SUBTITLE_FETCH_RETRY_DELAY_MS);
    }
    function appendCorrectedSubtitleOption(lanDoc, method) {
        if (!currentVideoKey) return;
        const stored = getCorrectedSubtitle(currentVideoKey);
        if (stored && stored.body && stored.body.length > 0) {
            const doc = lanDoc || stored.lanDoc || '已修正';
            const m = method || stored.method || 'ai';
            const idx = allSubtitles.findIndex(s => s.id === 'ai-corrected');
            if (idx >= 0) { allSubtitles[idx].body = stored.body; allSubtitles[idx].lan_doc = doc; allSubtitles[idx].editMethod = m; }
            else allSubtitles.unshift({ id: 'ai-corrected', lan_doc: doc, isAI: true, body: stored.body, editMethod: m });
        }
        const userSubs = getUserSubtitlesList(currentVideoKey);
        for (const us of userSubs) {
            const idx = allSubtitles.findIndex(s => s.id === us.id);
            if (idx >= 0) { allSubtitles[idx].body = us.body; allSubtitles[idx].lan_doc = us.lanDoc; allSubtitles[idx].isUserEdited = true; allSubtitles[idx].editMethod = 'manual'; }
            else allSubtitles.unshift({ id: us.id, lan_doc: us.lanDoc, isUserEdited: true, body: us.body, editMethod: 'manual' });
        }
    }
    let loadSubtitleGeneration = 0;
    async function loadSubtitle(sub) {
        if (!sub) return;
        if (selectedSubtitleId === sub.id && currentSubtitleData?.body?.length > 0) return;
        selectedSubtitleId = sub.id;
        subtitleSearchKeyword = '';
        previewRenderedCount = 0;
        expandedSearch = false;
        if (autoGenerateTimer) { clearTimeout(autoGenerateTimer); autoGenerateTimer = null; }
        const afterLoad = () => {
            if (bseas_auto_open_panel && !panelVisible) {
                panelVisible = true;
                document.querySelector('.bseas-panel')?.classList.add('show');
                switchTab(bseas_auto_open_tab);
            }
            if (bseas_auto_summary && !bseas_disable_api && currentSubtitleData?.body?.length && !getCachedSummary(currentVideoKey) && bseas_api_key && !isGeneratingAI) {
                autoGenerateTimer = setTimeout(() => {
                    autoGenerateTimer = null;
                    if (isGeneratingAI) return;
                    switchTab('ai');
                    setTimeout(() => { const btn = document.getElementById('bseas-generate-btn'); if (btn && !isGeneratingAI) btn.click(); }, 50);
                }, 400);
            }
        };
        if (sub.body?.length > 0) { currentSubtitleData = sub; updateUI(); updateContent(); afterLoad(); return; }
        setLoadingState(true);
        const thisGen = ++loadSubtitleGeneration;
        sub.body = await fetchSubtitleContent(sub.subtitle_url);
        if (thisGen !== loadSubtitleGeneration) return;
        currentSubtitleData = sub;
        setLoadingState(false);
        updateUI(); updateContent(); afterLoad();
    }
    let isCorrectingSubtitle = false;
    let _correctProgressRAF = 0;
    let _correctBar = null;
    let _correctPhase = 0;
    let _correctPhase1Start = 0;
    let _correctEstimatedTotal = 0;
    function startCorrectProgress(bar, estimatedTotalChars) {
        if (!bar) return;
        _correctBar = bar;
        _correctPhase = 1;
        _correctEstimatedTotal = Math.max(estimatedTotalChars, 1000);
        bar.style.width = '0%';
        bar.style.transition = '';
        _correctPhase1Start = performance.now();
        const tick = (now) => {
            if (_correctPhase !== 1) return;
            const elapsed = now - _correctPhase1Start;
            const ratio = Math.min(elapsed / 20000, 1);
            const eased = 1 - Math.pow(1 - ratio, 3);
            bar.style.width = (eased * 20) + '%';
            if (ratio < 1) {
                _correctProgressRAF = requestAnimationFrame(tick);
            }
        };
        _correctProgressRAF = requestAnimationFrame(tick);
    }
    function updateCorrectProgress(receivedChars) {
        if (!_correctBar || _correctPhase === 0) return;
        if (_correctPhase === 1) {
            _correctPhase = 2;
            if (_correctProgressRAF) { cancelAnimationFrame(_correctProgressRAF); _correctProgressRAF = 0; }
        }
        const ratio = _correctEstimatedTotal > 0 ? Math.min(receivedChars / _correctEstimatedTotal, 1) : 0;
        bar_setPct(_correctBar, 20 + ratio * 80);
    }
    function bar_setPct(bar, pct) { if (bar) bar.style.width = pct + '%'; }
    function finishCorrectProgress(bar) {
        _correctPhase = 0;
        if (_correctProgressRAF) { cancelAnimationFrame(_correctProgressRAF); _correctProgressRAF = 0; }
        if (!bar) return;
        bar.style.transition = 'width 0.3s ease';
        bar.style.width = '100%';
        setTimeout(() => { bar.style.transition = ''; bar.style.width = '0%'; }, 600);
    }
    async function runAICorrectSubtitle() {
        if (isCorrectingSubtitle) return;
        if (!currentSubtitleData?.body?.length) { showToast('请先选择字幕', 'warning'); return; }
        if (currentSubtitleData?.id === 'ai-corrected') { showToast('已修正字幕无需重复修正', 'warning'); return; }
        if (bseas_disable_api) { showToast('已禁用 API，无法修正', 'warning'); return; }
        if (!bseas_api_key) { showToast('未配置 API Key', 'warning'); return; }
        const correctionText = getPlainSubtitleText();
        if (bseas_confirm_enabled && correctionText.length > bseas_confirm_chars) {
            if (!confirm(`字幕文字量过多（${correctionText.length} 字），调用 AI 修正可能会消耗较多 Tokens，是否继续？`)) return;
        }
        isCorrectingSubtitle = true;
        const btn = document.getElementById('bseas-ai-correct-btn');
        const bar = btn?.querySelector('.bseas-correct-progress');
        if (btn) { btn.classList.add('loading'); const sp = btn.querySelector('span'); if (sp) sp.textContent = '修正中...'; }
        const curJson = JSON.stringify(currentSubtitleData.body.map(it => ({ content: it.content })));
        startCorrectProgress(bar, curJson.length * 1.1);
        showToast('开始修正字幕，耗时较长，请耐心等候', '');
        try {
            const originalBody = currentSubtitleData.body;
            const lanDoc = currentSubtitleData.lan_doc || '已修正';
            if (!hotComments.length) { try { hotComments = await fetchHotComments(); } catch (e) {} }
            const prompt = buildCorrectSubtitlePrompt();
            const messages = [{ role: 'user', content: prompt }];
            const resp = await callAPIStream(messages, (text, reasoning) => updateCorrectProgress(text.length + (reasoning ? reasoning.length * 0.25 : 0)));
            const parsed = parseCorrectedSubtitleJSON(resp);
            if (!parsed || parsed.length !== originalBody.length) throw new Error('修正条目数不匹配，请重试');
            const body = parsed.map((it, i) => ({ from: originalBody[i].from, to: originalBody[i].to, content: it.content }));
            setCorrectedSubtitle(currentVideoKey, body, lanDoc, 'ai');
            appendCorrectedSubtitleOption(lanDoc, 'ai');
            const corrected = allSubtitles.find(s => s.id === 'ai-corrected');
            if (corrected) await loadSubtitle(corrected);
            showToast('字幕修正完成', 'success');
        } catch (e) {
            showToast('修正失败: ' + (e?.message || '未知错误'), 'error');
        } finally {
            finishCorrectProgress(bar);
            isCorrectingSubtitle = false;
            const btn2 = document.getElementById('bseas-ai-correct-btn');
            if (btn2) { btn2.classList.remove('loading'); const sp = btn2.querySelector('span'); if (sp) sp.textContent = 'AI 修正字幕'; }
        }
    }
    function openSRTPasteDialog() {
        if (!currentVideoKey) { showToast('请先加载视频', 'warning'); return; }
        const existing = document.querySelector('.bseas-edit-overlay.bseas-srtpaste-overlay');
        if (existing) return;
        const video = document.querySelector('#bilibili-player video') || document.querySelector('video');
        const videoDur = video ? video.duration : 0;
        const overlay = document.createElement('div');
        overlay.className = 'bseas-edit-overlay bseas-srtpaste-overlay';
        safeSetInnerHTML(overlay, `<div class="bseas-edit-modal" style="max-width:560px;"><div class="bseas-edit-modal-header"><span>导入字幕 - 粘贴SRT</span></div><div class="bseas-edit-modal-body" style="padding:16px 20px;"><div style="font-size:13px;color:var(--bseas-text-muted);margin-bottom:10px;">请粘贴SRT格式字幕内容${videoDur ? `（视频时长 ${formatTime(videoDur)}）` : ''}：</div><textarea id="bseas-srtpaste-input" class="bseas-text-area" style="width:100%;min-height:260px;font-family:monospace;font-size:13px;resize:vertical;" placeholder="1\n00:00:01,000 --> 00:00:03,000\n字幕内容\n..."></textarea><div id="bseas-srtpaste-hint" style="font-size:12px;color:var(--bseas-text-muted);margin-top:8px;"></div></div><div class="bseas-edit-modal-footer"><button class="bseas-edit-modal-btn cancel">取消</button><button class="bseas-edit-modal-btn save" id="bseas-srtpaste-confirm">解析并编辑</button></div></div>`);
        document.body.appendChild(overlay);
        const inputEl = overlay.querySelector('#bseas-srtpaste-input');
        const hintEl = overlay.querySelector('#bseas-srtpaste-hint');
        const closeDialog = () => { overlay.querySelector('.bseas-edit-modal')?.classList.add('closing'); overlay.classList.add('closing'); setTimeout(() => { overlay.remove(); document.removeEventListener('keydown', escHandler); }, 200); };
        overlay.querySelector('.cancel').addEventListener('click', closeDialog);
        overlay.addEventListener('click', e => { if (e.target === overlay) closeDialog(); });
        const escHandler = e => { if (e.key === 'Escape') closeDialog(); };
        document.addEventListener('keydown', escHandler);
        overlay.querySelector('#bseas-srtpaste-confirm').addEventListener('click', () => {
            const text = inputEl.value.trim();
            if (!text) { showToast('请粘贴SRT内容', 'warning'); return; }
            const parsed = parseSRT(text);
            if (parsed.length === 0) { showToast('未解析到有效字幕，请检查格式', 'warning'); return; }
            let overCount = 0;
            if (videoDur && videoDur > 0) {
                for (const it of parsed) { if (it.to > videoDur + 1) overCount++; }
            }
            document.removeEventListener('keydown', escHandler);
            closeDialog();
            openSubtitleEditor({ isNew: true, presetBody: parsed });
            if (overCount > 0) setTimeout(() => showToast(`解析 ${parsed.length} 条，其中 ${overCount} 条时间超出视频时长`, 'warning'), 300);
            else setTimeout(() => showToast(`解析成功 ${parsed.length} 条字幕`, 'success'), 300);
        });
        setTimeout(() => inputEl?.focus(), 100);
    }
    function openSubtitleEditor(opts) {
        opts = opts || {};
        const isNew = !!opts.isNew;
        if (!isNew && !currentSubtitleData?.body?.length) { showToast('请先选择字幕', 'warning'); return; }
        if (!currentVideoKey) { showToast('请先加载视频', 'warning'); return; }
        const existing = document.querySelector('.bseas-edit-overlay.bseas-editor-overlay');
        if (existing) existing.remove();
        const lanDoc = isNew ? '手动新建' : (currentSubtitleData.lan_doc || '字幕');
        const baseBody = opts.presetBody ? opts.presetBody : ((!isNew && currentSubtitleData?.body?.length) ? currentSubtitleData.body : []);
        const DEL_SVG = '<svg viewBox="0 0 24 24"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>';
        const PLUS_SVG = '<svg viewBox="0 0 24 24"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/></svg>';
        const DOWNLOAD_SVG = '<svg viewBox="0 0 24 24"><path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/></svg>';
        const FIND_SVG = '<svg viewBox="0 0 24 24"><path d="M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg>';
        let working = baseBody.map(it => ({ from: Number(it.from) || 0, to: Number(it.to) || 0, content: it.content || '' }));
        if (working.length === 0) working.push({ from: 0, to: 5, content: '' });
        const overlay = document.createElement('div');
        overlay.className = 'bseas-edit-overlay bseas-editor-overlay';
        const editTitlePrefix = isNew ? '导入字幕' : (currentSubtitleData?.isAI ? '编辑AI字幕' : (currentSubtitleData?.isUserEdited ? '编辑字幕' : '编辑字幕'));
        const titleText = `${editTitlePrefix} - ${escapeHtml(lanDoc)}`;
        safeSetInnerHTML(overlay, `<div class="bseas-edit-modal"><div class="bseas-edit-modal-header"><span id="bseas-edit-title">${titleText}（共${working.length}条）</span><button class="bseas-edit-tool-btn" id="bseas-edit-toggle-find" title="查找替换" style="padding:4px 8px;">${FIND_SVG}</button></div><div class="bseas-edit-findbar" id="bseas-edit-findbar"><div class="bseas-edit-find-row"><input type="text" class="bseas-edit-find-input" id="bseas-edit-find" placeholder="查找内容"><button class="bseas-edit-find-btn secondary" id="bseas-edit-find-next">下一个</button><span class="bseas-edit-find-count" id="bseas-edit-find-count"></span></div><div class="bseas-edit-find-row"><input type="text" class="bseas-edit-find-input" id="bseas-edit-replace" placeholder="替换为"><button class="bseas-edit-find-btn" id="bseas-edit-replace-one">替换</button><button class="bseas-edit-find-btn" id="bseas-edit-replace-all">全部替换</button></div></div><div class="bseas-edit-modal-body" id="bseas-edit-body"></div><div class="bseas-edit-modal-footer"><button class="bseas-edit-modal-btn cancel">取消</button><button class="bseas-edit-modal-btn" id="bseas-edit-export-srt" style="background:rgba(0,174,236,0.1);color:var(--bseas-primary);">${DOWNLOAD_SVG}<span style="margin-left:4px;">导出SRT</span></button><button class="bseas-edit-modal-btn save">保存</button></div></div>`);
        document.body.appendChild(overlay);
        const bodyEl = overlay.querySelector('#bseas-edit-body');
        const titleEl = overlay.querySelector('#bseas-edit-title');
        let findCursor = { entry: 0, offset: 0 };
        function flushInputs() {
            const entries = bodyEl.querySelectorAll('.bseas-edit-entry');
            entries.forEach((entry, i) => {
                if (!working[i]) return;
                const fromEl = entry.querySelector('.bseas-edit-time[data-field="from"]');
                const toEl = entry.querySelector('.bseas-edit-time[data-field="to"]');
                const ta = entry.querySelector('.bseas-edit-textarea');
                if (fromEl) { const v = parseTimeInput(fromEl.value); if (v != null) working[i].from = v; }
                if (toEl) { const v = parseTimeInput(toEl.value); if (v != null) working[i].to = v; }
                if (ta) working[i].content = ta.value;
            });
        }
        function renderEntries() {
            const html = working.map((it, i) => `<div class="bseas-edit-entry" data-idx="${i}"><div class="bseas-edit-times"><input class="bseas-edit-time" data-field="from" value="${escapeHtml(formatTimeWithMs(it.from))}" title="开始时间 (M:SS.ms)"><span class="bseas-edit-arrow"><svg viewBox="0 0 24 24"><path d="M14 5l-1.41 1.41L16.17 10H4v2h12.17l-3.58 3.59L14 17l6-6z"/></svg></span><input class="bseas-edit-time" data-field="to" value="${escapeHtml(formatTimeWithMs(it.to))}" title="结束时间 (M:SS.ms)"></div><textarea class="bseas-edit-textarea" rows="1">${escapeHtml(it.content || '')}</textarea><div class="bseas-edit-actions"><button class="bseas-edit-add" data-add-idx="${i}" title="在此条之前新建">${PLUS_SVG}</button><button class="bseas-edit-del" data-del-idx="${i}" title="删除该条">${DEL_SVG}</button></div></div>`).join('');
            safeSetInnerHTML(bodyEl, html);
            if (titleEl) titleEl.textContent = `${editTitlePrefix} - ${lanDoc}（共${working.length}条）`;
        }
        renderEntries();
        bodyEl.addEventListener('click', (e) => {
            const delBtn = e.target.closest('.bseas-edit-del');
            if (delBtn) {
                e.stopPropagation();
                flushInputs();
                const idx = parseInt(delBtn.dataset.delIdx, 10);
                if (isNaN(idx) || idx < 0 || idx >= working.length) return;
                working.splice(idx, 1);
                if (working.length === 0) working.push({ from: 0, to: 5, content: '' });
                renderEntries();
                return;
            }
            const addBtn = e.target.closest('.bseas-edit-add');
            if (addBtn) {
                e.stopPropagation();
                flushInputs();
                const insertIdx = parseInt(addBtn.dataset.addIdx, 10);
                if (isNaN(insertIdx) || insertIdx < 0 || insertIdx > working.length) return;
                const prevTo = insertIdx > 0 ? working[insertIdx - 1].to : 0;
                working.splice(insertIdx, 0, { from: prevTo, to: prevTo + 5, content: '' });
                renderEntries();
                const newEntry = bodyEl.querySelectorAll('.bseas-edit-entry')[insertIdx];
                if (newEntry) {
                    newEntry.scrollIntoView({ block: 'center' });
                    const ta = newEntry.querySelector('.bseas-edit-textarea');
                    if (ta) ta.focus();
                }
            }
        });
        const closeOverlay = () => {
            const modal = overlay.querySelector('.bseas-edit-modal');
            if (modal) {
                modal.classList.add('closing');
                overlay.classList.add('closing');
                setTimeout(() => { overlay.remove(); document.removeEventListener('keydown', escHandler); }, 200);
            } else {
                overlay.remove(); document.removeEventListener('keydown', escHandler);
            }
        };
        overlay.addEventListener('click', (e) => { e.stopPropagation(); if (e.target === overlay) closeOverlay(); });
        const escHandler = (e) => { if (e.key === 'Escape') closeOverlay(); };
        document.addEventListener('keydown', escHandler);
        overlay.querySelector('.cancel').addEventListener('click', (e) => { e.stopPropagation(); closeOverlay(); });
        overlay.querySelector('#bseas-edit-export-srt').addEventListener('click', (e) => {
            e.stopPropagation();
            flushInputs();
            const text = buildSRTFromBody(working);
            if (!text) { showToast('无字幕可导出', 'warning'); return; }
            const title = sanitizeFilename(getVideoTitle()) || 'subtitle';
            const a = document.createElement('a');
            a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
            a.download = `${title}.srt`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 1000);
            showToast('SRT 导出成功', 'success');
        });
        const findbar = overlay.querySelector('#bseas-edit-findbar');
        overlay.querySelector('#bseas-edit-toggle-find').addEventListener('click', (e) => {
            e.stopPropagation();
            findbar.classList.toggle('open');
            if (findbar.classList.contains('open')) overlay.querySelector('#bseas-edit-find')?.focus();
        });
        function countMatches(findStr) {
            if (!findStr) return 0;
            let n = 0;
            for (const it of working) { let idx = 0; while ((idx = it.content.indexOf(findStr, idx)) !== -1) { n++; idx += findStr.length; } }
            return n;
        }
        function updateFindCount() {
            const f = overlay.querySelector('#bseas-edit-find').value;
            const cntEl = overlay.querySelector('#bseas-edit-find-count');
            if (cntEl) cntEl.textContent = f ? `${countMatches(f)} 处` : '';
        }
        overlay.querySelector('#bseas-edit-find').addEventListener('input', () => { findCursor = { entry: 0, offset: 0 }; updateFindCount(); });
        function findNextOccurrence(findStr, fromEntry, fromOffset) {
            for (let i = fromEntry; i < working.length; i++) {
                const content = working[i].content;
                const start = i === fromEntry ? fromOffset : 0;
                const idx = content.indexOf(findStr, start);
                if (idx !== -1) return { entry: i, offset: idx };
            }
            for (let i = 0; i <= fromEntry && i < working.length; i++) {
                const content = working[i].content;
                const idx = content.indexOf(findStr, 0);
                if (idx !== -1) return { entry: i, offset: idx };
            }
            return null;
        }
        overlay.querySelector('#bseas-edit-find-next').addEventListener('click', (e) => {
            e.stopPropagation();
            flushInputs();
            const f = overlay.querySelector('#bseas-edit-find').value;
            if (!f) return;
            const total = countMatches(f);
            if (total === 0) { showToast('未找到匹配项', ''); return; }
            const found = findNextOccurrence(f, findCursor.entry, findCursor.offset);
            if (found) {
                findCursor = { entry: found.entry, offset: found.offset + f.length };
                const entryEl = bodyEl.querySelectorAll('.bseas-edit-entry')[found.entry];
                if (entryEl) {
                    entryEl.scrollIntoView({ block: 'center' });
                    const ta = entryEl.querySelector('.bseas-edit-textarea');
                    if (ta) { ta.focus(); ta.setSelectionRange(found.offset, found.offset + f.length); }
                }
            }
            updateFindCount();
        });
        overlay.querySelector('#bseas-edit-replace-one').addEventListener('click', (e) => {
            e.stopPropagation();
            flushInputs();
            const f = overlay.querySelector('#bseas-edit-find').value;
            const r = overlay.querySelector('#bseas-edit-replace').value;
            if (!f) return;
            const found = findNextOccurrence(f, findCursor.entry, findCursor.offset);
            if (!found) { showToast('未找到匹配项', ''); return; }
            working[found.entry].content = working[found.entry].content.slice(0, found.offset) + r + working[found.entry].content.slice(found.offset + f.length);
            findCursor = { entry: found.entry, offset: found.offset + r.length };
            renderEntries();
            updateFindCount();
            showToast('已替换 1 处', 'success');
        });
        overlay.querySelector('#bseas-edit-replace-all').addEventListener('click', (e) => {
            e.stopPropagation();
            flushInputs();
            const f = overlay.querySelector('#bseas-edit-find').value;
            const r = overlay.querySelector('#bseas-edit-replace').value;
            if (!f) return;
            let n = 0;
            for (const it of working) {
                if (it.content.includes(f)) { n += it.content.split(f).length - 1; it.content = it.content.split(f).join(r); }
            }
            findCursor = { entry: 0, offset: 0 };
            renderEntries();
            updateFindCount();
            showToast(n ? `已替换 ${n} 处` : '未找到匹配项', n ? 'success' : '');
        });
        overlay.querySelector('.save').addEventListener('click', (e) => {
            e.stopPropagation();
            flushInputs();
            const editedBody = working.map(it => {
                const from = Number(it.from) || 0;
                let to = Number(it.to) || 0;
                if (to < from) to = from;
                return { from, to, content: it.content || '' };
            });
            if (editedBody.length === 0) { showToast('至少保留一条字幕', 'warning'); return; }
            const isEditingAI = !isNew && currentSubtitleData?.isAI;
            const isEditingUser = !isNew && currentSubtitleData?.isUserEdited;
            let savedId;
            if (isEditingUser) {
                savedId = saveUserSubtitleItem(currentVideoKey, editedBody, lanDoc, currentSubtitleData.id);
            } else {
                const existing = getUserSubtitlesList(currentVideoKey);
                let n = 1;
                while (existing.some(s => s.id === 'user-' + n)) n++;
                const autoName = isNew ? ('手动字幕' + n) : ('中文' + n);
                savedId = saveUserSubtitleItem(currentVideoKey, editedBody, autoName, null);
            }
            appendCorrectedSubtitleOption();
            const saved = allSubtitles.find(s => s.id === savedId);
            if (saved) loadSubtitle(saved);
            showToast('字幕编辑已保存', 'success');
            closeOverlay();
        });
    }
    let _lastTabIndex = 0;
    function switchTab(tab) {
        if (tab === currentTab) return;
        const newIdx = TAB_ORDER.indexOf(tab);
        const direction = newIdx >= _lastTabIndex ? 'right' : 'left';
        _lastTabIndex = newIdx < 0 ? 0 : newIdx;
        currentTab = tab;
        if (followModeActive && tab !== 'preview') stopFollowMode();
        const tabsEl = document.querySelector('.bseas-tabs');
        if (tabsEl) tabsEl.classList.toggle('hidden', tab === 'settings');
        document.querySelectorAll('.bseas-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
        const fNormal = document.getElementById('bseas-footer-normal');
        const fSettings = document.getElementById('bseas-footer-settings');
        if (fNormal && fSettings) {
            fNormal.style.display = tab === 'settings' ? 'none' : 'flex';
            fSettings.style.display = tab === 'settings' ? 'flex' : 'none';
        }
        updateContent();
        updateTabBackTopHint();
        const animTarget = document.querySelector('.bseas-tab-body');
        if (animTarget) {
            animTarget.classList.remove('anim-right', 'anim-left');
            void animTarget.offsetWidth;
            animTarget.classList.add(direction === 'right' ? 'anim-right' : 'anim-left');
        }
    }

    // ===================== 17. UI 创建与事件 =====================
    // 触发按钮配色刷新与窗口尺寸重定位只在首次加载时注册一次：createUI 会在保存设置后重建面板，
    // 若在此处注册会导致定时器与 resize 监听随重建次数累积
    let urlWatchTimer = null;
    let layoutResizeBound = false;
    // 触发按钮矩形缓存与失效监听：模块级单例，避免随面板重建重复绑定
    let _triggerBtnRect = null;
    let _triggerBtnRectInvalidationBound = false;
    function bindTriggerBtnRectInvalidation() {
        if (_triggerBtnRectInvalidationBound) return;
        _triggerBtnRectInvalidationBound = true;
        document.addEventListener('mouseup', () => { _triggerBtnRect = null; });
        window.addEventListener('resize', () => { _triggerBtnRect = null; });
    }
    // URL 兜底检查：覆盖未走 history API 的导航场景
    function startUrlWatchLoop() {
        if (urlWatchTimer) return;
        urlWatchTimer = setInterval(handleUrlChange, 3000);
    }
    function bindPanelResize() {
        if (layoutResizeBound) return;
        layoutResizeBound = true;
        let resizeRafPending = false;
        window.addEventListener('resize', () => {
            if (resizeRafPending) return;
            resizeRafPending = true;
            requestAnimationFrame(() => {
                resizeRafPending = false;
                const container = document.querySelector('.bseas-container');
                if (!container) return;
                const panel = container.querySelector('.bseas-panel');
                if (panel) panel.classList.add('no-transition');
                applySavedPanelPosition(container);
                if (panel) requestAnimationFrame(() => requestAnimationFrame(() => panel.classList.remove('no-transition')));
            });
        });
    }
    function createUI() {
        if (document.querySelector('.bseas-container')) return;
        const c = document.createElement('div');
        c.className = 'bseas-container';
        const showApiWarning = !bseas_api_key && !bseas_disable_api;
        safeSetInnerHTML(c, `
            <button class="bseas-trigger-btn" title="B站字幕获取、AI分析及广告跳过工具（可拖拽）">${BRAND_ICON_SVG}<span class="bseas-status-dot"></span></button>
            <div class="bseas-panel">
                <div class="bseas-content"><div class="bseas-sticky-top"><div class="bseas-header">
                    <div class="bseas-header-text">
                        <div class="bseas-title-row"><span class="bseas-title-icon">${BRAND_ICON_SVG}</span><div class="bseas-title">B站字幕获取、AI分析及广告跳过</div></div>
                        <div class="bseas-subtitle-info">点击刷新</div>
                        <div class="bseas-ad-hint" id="bseas-ad-hint">广告跳过功能仅在进行AI分析后可用</div>
                    </div>
                    <div class="bseas-header-actions">
                        <button class="bseas-icon-btn" id="bseas-refresh-btn" title="刷新"><svg viewBox="0 0 24 24"><path d="M17.65 6.35A7.958 7.958 0 0012 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0112 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg></button>
                        <button class="bseas-icon-btn settings-btn" id="bseas-settings-btn" title="设置"><svg viewBox="0 0 24 24"><path d="M19.14,12.94c0.04-0.3,0.06-0.61,0.06-0.94c0-0.32-0.02-0.64-0.06-0.94l2.03-1.58c0.18-0.14,0.23-0.41,0.12-0.61l-1.92-3.32c-0.12-0.22-0.37-0.29-0.59-0.22l-2.39,0.96c-0.5-0.38-1.03-0.7-1.62-0.94L14.4,2.81c-0.04-0.24-0.24-0.41-0.48-0.41h-3.84c-0.24,0-0.43,0.17-0.47,0.41L9.25,5.35C8.66,5.59,8.12,5.92,7.63,6.29L5.24,5.33c-0.22-0.08-0.47,0-0.59,0.22L2.73,8.87C2.62,9.08,2.66,9.34,2.86,9.48l2.03,1.58C4.84,11.36,4.8,11.69,4.8,12s0.02,0.64,0.06,0.94l-2.03,1.58c-0.18,0.14-0.23,0.41-0.12,0.61l1.92,3.32c0.12,0.22,0.37,0.29,0.59,0.22l2.39-0.96c0.5,0.38,1.03,0.7,1.62,0.94l0.36,2.54c0.05,0.24,0.24,0.41,0.48,0.41h3.84c0.24,0,0.44-0.17,0.47-0.41l0.36-2.54c0.59-0.24,1.13-0.56,1.62-0.94l2.39,0.96c0.22,0.08,0.47,0,0.59-0.22l1.92-3.32c0.12-0.22,0.07-0.49-0.12-0.61L19.14,12.94z M12,15.6c-1.98,0-3.6-1.62-3.6-3.6s1.62-3.6,3.6-3.6s3.6,1.62,3.6,3.6S13.98,15.6,12,15.6z"/></svg></button>
                    </div>
                </div>
                <div class="bseas-api-warning-container">${showApiWarning ? `<div class="bseas-api-warning"><span class="bseas-api-warning-icon"><svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg></span><span class="bseas-api-warning-text">未设置API Key，AI分析及广告跳过相关功能将无法使用</span><button class="bseas-api-warning-btn" id="bseas-go-settings">去设置</button></div>` : ''}</div>
                <div class="bseas-source-section"><div class="bseas-source-header" id="bseas-source-toggle"><span class="bseas-source-label">字幕</span><span class="bseas-source-arrow collapsed" id="bseas-source-arrow"><svg viewBox="0 0 24 24"><path d="M7 10l5 5 5-5z"/></svg></span></div><div class="bseas-collapse" id="bseas-source-collapse"><div class="bseas-collapse-inner"><div class="bseas-source-body" id="bseas-source-body"><div style="color:var(--bseas-text-dim);font-size:13px;">暂无数据</div></div></div></div></div>
                <div class="bseas-tabs"><button class="bseas-tab active" data-tab="preview">浏览</button><button class="bseas-tab" data-tab="ai">AI 分析</button><button class="bseas-tab" data-tab="text">文本</button></div></div><div class="bseas-tab-body"><div class="bseas-empty">正在初始化...</div></div></div>
                <div class="bseas-footer">
                    <div id="bseas-footer-normal" style="display:flex;gap:12px;width:100%;">
                        <button class="bseas-btn bseas-btn-secondary" id="bseas-play-btn" disabled><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 4.8c-1.7-0.9-3.1-0.2-3.1 1.6v11.2c0 1.8 1.4 2.5 3.1 1.6l9.6-5.5c1.7-0.9 1.7-2.5 0-3.4z"/></svg>播放</button>
                        <button class="bseas-btn bseas-btn-secondary" id="bseas-download-btn" disabled><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v11"/><path d="M7.5 10.5L12 15l4.5-4.5"/><path d="M4 20h16"/></svg>下载</button>
                        <button class="bseas-btn bseas-btn-secondary" id="bseas-copy-btn" disabled><svg viewBox="0 0 24 24" width="18" height="18"><path fill="currentColor" d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>复制全部</button>
                    </div>
                    <div id="bseas-footer-settings" style="display:none;gap:12px;width:100%;">
                        <button class="bseas-btn bseas-btn-secondary" id="bseas-s-cancel">取消</button>
                        <button class="bseas-btn bseas-btn-primary" id="bseas-s-save">保存设置</button>
                    </div>
                </div>
                <div class="bseas-resize-edge left"></div><div class="bseas-resize-edge right bseas-rz-seg" id="bseas-rz-top"></div><div class="bseas-resize-edge right bseas-rz-seg" id="bseas-rz-bottom"></div><div class="bseas-resize-edge right bseas-rz-indicator"></div><div class="bseas-resize-edge top"></div><div class="bseas-resize-edge bottom"></div><div class="bseas-resize-corner corner-tl"></div><div class="bseas-resize-corner corner-tr"></div><div class="bseas-resize-corner corner-bl"></div><div class="bseas-resize-corner corner-br"></div>
            </div>
        `);
        document.body.appendChild(c);
        applySavedPanelPosition(c);
        makeDraggable(c);
        if (bseas_panel_lock_size) c.querySelector('.bseas-panel')?.classList.add('size-locked');
        makeResizable(c);
        bindEvents(c);
        bindTriggerBtnRectInvalidation();
        startUrlWatchLoop();
        if (hasUpdate) showUpdateBadgeInPanel();
        bindPanelResize();
    }
    function applySavedPanelPosition(container) {
        const panel = container.querySelector('.bseas-panel');
        if (!panel) return;

        const winW = document.documentElement.clientWidth;
        const winH = document.documentElement.clientHeight;
        const manualPos = GM_getValue('bseas_panel_position', null);
        const preset = GM_getValue('bseas_panel_pos_preset', 'top-right');
        const TRIGGER_W = 60;

        container.style.left = 'auto';
        container.style.right = 'auto';
        container.style.top = 'auto';
        container.style.bottom = 'auto';

        if (manualPos) {
            if (manualPos.side === 'left') {
                container.style.left = Math.max(8, Math.min(winW - TRIGGER_W - 8, manualPos.dist)) + 'px';
                container.style.right = 'auto';
                panel.style.left = '0';
                panel.style.right = 'auto';
            } else {
                container.style.right = Math.max(8, Math.min(winW - TRIGGER_W - 8, manualPos.dist)) + 'px';
                container.style.left = 'auto';
                panel.style.right = '0';
                panel.style.left = 'auto';
            }
            container.style.top = Math.max(8, Math.min(winH - TRIGGER_W - 8, manualPos.top)) + 'px';
            container.style.bottom = 'auto';
            if (manualPos.top < winH / 2) { panel.style.top = '66px'; panel.style.bottom = 'auto'; }
            else { panel.style.bottom = '66px'; panel.style.top = 'auto'; }
        } else {
            if (preset.includes('left')) {
                container.style.left = '24px';
                container.style.right = 'auto';
                panel.style.left = '0';
                panel.style.right = 'auto';
            } else {
                container.style.right = '24px';
                container.style.left = 'auto';
                panel.style.right = '0';
                panel.style.left = 'auto';
            }
            if (preset.includes('top')) {
                container.style.top = '80px';
                container.style.bottom = 'auto';
                panel.style.top = '66px';
                panel.style.bottom = 'auto';
            } else {
                container.style.bottom = '24px';
                container.style.top = 'auto';
                panel.style.bottom = '66px';
                panel.style.top = 'auto';
            }
        }
        const savedSize = GM_getValue('bseas_panel_size', null);
        if (savedSize && savedSize.w && savedSize.h) {
            const winW = document.documentElement.clientWidth;
            const winH = document.documentElement.clientHeight;
            const maxW = Math.min(winW - 40, 550);
            const maxH = Math.min(winH - 120, 1100);
            let w, h;
            if (savedSize.winW && savedSize.winH) {
                const wRatio = savedSize.w / savedSize.winW;
                const hRatio = savedSize.h / savedSize.winH;
                const ratioW = Math.round(wRatio * winW);
                const ratioH = Math.round(hRatio * winH);
                w = Math.max(340, Math.min(maxW, Math.round(savedSize.w + (ratioW - savedSize.w) * 0.45)));
                h = Math.max(320, Math.min(maxH, ratioH));
            } else {
                w = Math.max(340, Math.min(maxW, savedSize.w));
                h = Math.max(320, Math.min(maxH, savedSize.h));
            }
            panel.style.width = w + 'px';
            panel.style.height = h + 'px';
        } else {
            panel.style.width = '';
            panel.style.height = '';
        }
        updatePanelTriggerClass(panel);
    }
    // 依据按钮相对面板的位置，标注水平/垂直象限，用于指示条与角热区的显隐
    function updatePanelTriggerClass(panel) {
        if (!panel) return;
        const manualPos = GM_getValue('bseas_panel_position', null);
        const preset = GM_getValue('bseas_panel_pos_preset', 'top-right');
        let hSide, vSide;
        if (manualPos) {
            hSide = manualPos.side;
            vSide = manualPos.top < document.documentElement.clientHeight / 2 ? 'top' : 'bottom';
        } else {
            hSide = preset.includes('left') ? 'left' : 'right';
            vSide = preset.includes('top') ? 'top' : 'bottom';
        }
        panel.classList.toggle('trigger-h-left', hSide === 'left');
        panel.classList.toggle('trigger-h-right', hSide === 'right');
        panel.classList.toggle('trigger-v-top', vSide === 'top');
        panel.classList.toggle('trigger-v-bottom', vSide === 'bottom');
    }
    // 面板唤出后2秒渐隐指示条
    function scheduleIndicatorFade(panel) {
        if (_indicatorFadeTimer) { clearTimeout(_indicatorFadeTimer); _indicatorFadeTimer = null; }
        if (!panel) return;
        panel.classList.remove('indicators-faded');
        _indicatorFadeTimer = setTimeout(() => {
            panel.classList.add('indicators-faded');
            _indicatorFadeTimer = null;
        }, 5000);
    }
    function clearIndicatorFade() {
        if (_indicatorFadeTimer) { clearTimeout(_indicatorFadeTimer); _indicatorFadeTimer = null; }
    }
    function makeResizable(container) {
        const panel = container.querySelector('.bseas-panel');
        if (!panel) return;
        const edges = panel.querySelectorAll('.bseas-resize-edge');
        const corners = panel.querySelectorAll('.bseas-resize-corner');
        if (!edges.length) return;
        if (_resizeDocHandlers) {
            document.removeEventListener('mousemove', _resizeDocHandlers.move);
            document.removeEventListener('mouseup', _resizeDocHandlers.up);
            window.removeEventListener('blur', _resizeDocHandlers.up);
            _resizeDocHandlers = null;
        }
        // 锁定窗口大小后不再绑定缩放事件（缩放热区已由样式隐藏）
        if (bseas_panel_lock_size) return;
        let resizing = false, dir = '', startW = 0, startH = 0, startX = 0, startY = 0, curTs = '', curTv = '';
        const getTriggerSide = () => {
            const manualPos = GM_getValue('bseas_panel_position', null);
            const preset = GM_getValue('bseas_panel_pos_preset', 'top-right');
            if (manualPos) return manualPos.side;
            return preset.includes('left') ? 'left' : 'right';
        };
        const getTriggerVertical = () => {
            const manualPos = GM_getValue('bseas_panel_position', null);
            const preset = GM_getValue('bseas_panel_pos_preset', 'top-right');
            if (manualPos) return manualPos.top < document.documentElement.clientHeight / 2 ? 'top' : 'bottom';
            return preset.includes('top') ? 'top' : 'bottom';
        };
        const onDown = (e, edge, isCorner) => {
            if (e.button !== 0) return;
            e.preventDefault(); e.stopPropagation();
            resizing = true;
            if (isCorner) {
                dir = 'corner';
            } else {
                dir = edge.classList.contains('left') ? 'left'
                    : edge.classList.contains('right') ? 'right'
                    : edge.classList.contains('top') ? 'top' : 'bottom';
            }
            const rect = panel.getBoundingClientRect();
            startW = rect.width; startH = rect.height;
            startX = e.clientX; startY = e.clientY;
            updatePanelTriggerClass(panel);
            curTs = getTriggerSide();
            curTv = getTriggerVertical();
            panel.classList.add('no-transition', 'resizing');
            if (_indicatorFadeTimer) { clearTimeout(_indicatorFadeTimer); _indicatorFadeTimer = null; }
            panel.classList.remove('indicators-faded');
            document.body.style.userSelect = 'none';
        };
        const onMove = (e) => {
            if (!resizing) return;
            const dx = e.clientX - startX, dy = e.clientY - startY;
            const maxW = Math.min(document.documentElement.clientWidth - 40, 550);
            const maxH = Math.min(document.documentElement.clientHeight - 120, 1100);
            let newW = startW, newH = startH;
            if (dir === 'left') newW = startW - dx;
            else if (dir === 'right') newW = startW + dx;
            else if (dir === 'top') newH = startH - dy;
            else if (dir === 'bottom') newH = startH + dy;
            else if (dir === 'corner') {
                // 斜拖角：水平按远离按钮边方向、垂直按远离按钮边方向
                newW = curTs === 'right' ? startW - dx : startW + dx;
                newH = curTv === 'top' ? startH + dy : startH - dy;
            }
            newW = Math.max(340, Math.min(maxW, newW));
            newH = Math.max(320, Math.min(maxH, newH));
            panel.style.width = newW + 'px';
            panel.style.height = newH + 'px';
        };
        const onUp = () => {
            if (!resizing) return;
            resizing = false;
            document.body.style.userSelect = '';
            panel.classList.remove('no-transition', 'resizing');
            GM_setValue('bseas_panel_size', { w: panel.offsetWidth, h: panel.offsetHeight, winW: document.documentElement.clientWidth, winH: document.documentElement.clientHeight });
            if (panel.classList.contains('show')) scheduleIndicatorFade(panel);
        };
        edges.forEach(edge => edge.addEventListener('mousedown', e => onDown(e, edge, false)));
        corners.forEach(corner => corner.addEventListener('mousedown', e => onDown(e, corner, true)));
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
        window.addEventListener('blur', onUp);
        _resizeDocHandlers = { move: onMove, up: onUp };
    }
    function makeDraggable(container) {
        const handle = container.querySelector('.bseas-header-text');
        const triggerBtn = container.querySelector('.bseas-trigger-btn');
        const panel = container.querySelector('.bseas-panel');
        _dragDocHandlers.forEach(h => {
            document.removeEventListener('mousemove', h.move);
            document.removeEventListener('mouseup', h.up);
            window.removeEventListener('blur', h.up);
        });
        _dragDocHandlers = [];
        function setupDrag(element, isTrigger) {
            let isDragging = false, isMouseDown = false, startX = 0, startY = 0, offsetX = 0, offsetY = 0, hasMoved = false;
            let dragVW = 0, dragVH = 0, dragW = 0;
            element.addEventListener('mousedown', (e) => {
                if (e.button !== 0) return;
                if (!isTrigger && e.target.closest('button, a')) return;
                isMouseDown = true;
                hasMoved = false;
                const rect = container.getBoundingClientRect();
                startX = e.clientX; startY = e.clientY;
                offsetX = e.clientX - rect.left; offsetY = e.clientY - rect.top;
                // 拖拽边界量在按下时缓存，避免移动过程中反复读取布局
                dragVW = document.documentElement.clientWidth;
                dragVH = document.documentElement.clientHeight;
                dragW = container.offsetWidth;
                if (!isTrigger) e.preventDefault();
            });
            const onMouseMove = (e) => {
                if (!isMouseDown) return;
                const dx = e.clientX - startX, dy = e.clientY - startY;
                if (!hasMoved && Math.sqrt(dx * dx + dy * dy) > 5) {
                    hasMoved = true; isDragging = true;
                    panel.classList.add('no-transition');
                    container.style.right = 'auto';
                    container.style.bottom = 'auto';
                    const rect = container.getBoundingClientRect();
                    container.style.left = rect.left + 'px';
                    container.style.top = rect.top + 'px';
                    document.body.style.userSelect = 'none';
                }
                if (isDragging) {
                    let x = e.clientX - offsetX, y = e.clientY - offsetY;
                    x = Math.max(8, Math.min(dragVW - dragW - 8, x));
                    y = Math.max(8, Math.min(dragVH - 60, y));
                    container.style.left = x + 'px';
                    container.style.top = y + 'px';
                }
            };
            const onMouseUp = () => {
                if (!isMouseDown) return;
                isMouseDown = false;
                if (isDragging) {
                    isDragging = false;
                    document.body.style.userSelect = '';
                    const rect = container.getBoundingClientRect();
                    const winW = document.documentElement.clientWidth;
                    let side, dist;
                    if (rect.left + rect.width / 2 < winW / 2) {
                        side = 'left';
                        dist = rect.left;
                    } else {
                        side = 'right';
                        dist = winW - rect.right;
                    }
                    GM_setValue('bseas_panel_position', { side, dist, top: rect.top });
                    applySavedPanelPosition(container);
                    requestAnimationFrame(() => requestAnimationFrame(() => { panel.classList.remove('no-transition'); }));
                    if (isTrigger) element._wasDragged = true;
                }
            };
            document.addEventListener('mousemove', onMouseMove);
            document.addEventListener('mouseup', onMouseUp);
            window.addEventListener('blur', onMouseUp);
            _dragDocHandlers.push({ move: onMouseMove, up: onMouseUp });
        }
        if (handle) setupDrag(handle, false);
        if (triggerBtn) setupDrag(triggerBtn, true);
    }
    function saveSettings() {
        const get = (id, prop, fallback) => {
            const el = document.getElementById(id);
            if (!el) return fallback;
            const v = el[prop];
            return v === undefined ? fallback : v;
        };
        const val = (id, fb) => get(id, 'value', fb);
        const chk = (id, fb) => get(id, 'checked', fb);
        bseas_platform = val('bseas-s-platform', bseas_platform);
        bseas_api_url = (val('bseas-s-url', bseas_api_url) || '').trim();
        bseas_api_key = (val('bseas-s-key', bseas_api_key) || '').trim();
        const selectedModel = val('bseas-s-model-select', null);
        const customModel = (val('bseas-s-model-custom', '') || '').trim();
        bseas_model = selectedModel === '自定义' ? (customModel || bseas_model) : (selectedModel || bseas_model);
        bseas_auto_summary = chk('bseas-s-auto', bseas_auto_summary);
        bseas_opinion_analysis = chk('bseas-s-opinion', bseas_opinion_analysis);
        bseas_deep_thinking = chk('bseas-s-deep-thinking', bseas_deep_thinking);
        bseas_auto_skip_ad = chk('bseas-s-auto-skip', bseas_auto_skip_ad);
        bseas_auto_open_panel = chk('bseas-s-auto-open', bseas_auto_open_panel);
        bseas_auto_open_tab = val('bseas-s-auto-tab', bseas_auto_open_tab);
        const dv = val('bseas-s-detail', null);
        if (dv) bseas_detail_level = dv;
        const oc = document.getElementById('bseas-s-opinion-count');
        if (oc) bseas_opinion_comments_count = parseInt(oc.value) || 30;
        bseas_disable_api = chk('bseas-s-disable-api', bseas_disable_api);
        const prevPosPreset = bseas_panel_pos_preset;
        bseas_panel_pos_preset = val('bseas-s-pos-preset', bseas_panel_pos_preset);
        bseas_confirm_enabled = chk('bseas-s-confirm-enable', bseas_confirm_enabled);
        bseas_confirm_chars = parseInt(val('bseas-s-confirm-chars', bseas_confirm_chars)) || 20000;
        bseas_ai_evaluation = chk('bseas-s-ai-evaluation', bseas_ai_evaluation);
        bseas_force_eval = chk('bseas-s-force-eval', bseas_force_eval);
        bseas_mindmap = chk('bseas-s-mindmap', bseas_mindmap);
        bseas_opinion_chart = chk('bseas-s-opinion-chart', bseas_opinion_chart);
        bseas_panel_lock_size = chk('bseas-s-lock-size', bseas_panel_lock_size);
        bseas_update_mode = val('bseas-s-update-mode', bseas_update_mode);
        // 窗口大小：仅在用户修改了输入框时保存；点过「恢复默认大小」则清除已保存尺寸，回到随窗口自适应的默认值
        const sizeWEl = document.getElementById('bseas-s-panel-w'), sizeHEl = document.getElementById('bseas-s-panel-h');
        if (sizeWEl && sizeHEl) {
            if (sizeWEl.dataset.default === '1') GM_deleteValue('bseas_panel_size');
            else {
                const pw = parseInt(sizeWEl.value, 10), ph = parseInt(sizeHEl.value, 10);
                const live = document.querySelector('.bseas-panel');
                if (isFinite(pw) && isFinite(ph) && (!live || pw !== live.offsetWidth || ph !== live.offsetHeight)) {
                    const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
                    // 指定尺寸按精确值保存（不记录窗口尺寸，避免随窗口比例缩放），并限制在允许范围内
                    GM_setValue('bseas_panel_size', { w: Math.max(340, Math.min(Math.min(vw - 40, 550), pw)), h: Math.max(320, Math.min(Math.min(vh - 120, 1100), ph)) });
                }
            }
        }
        GM_setValue('bseas_platform', bseas_platform);
        GM_setValue('bseas_api_url', bseas_api_url);
        GM_setValue('bseas_api_key_' + bseas_platform, bseas_api_key);
        GM_setValue('bseas_model', bseas_model);
        GM_setValue('bseas_auto_summary', bseas_auto_summary);
        GM_setValue('bseas_opinion_analysis', bseas_opinion_analysis);
        GM_setValue('bseas_deep_thinking', bseas_deep_thinking);
        GM_setValue('bseas_auto_skip_ad', bseas_auto_skip_ad);
        GM_setValue('bseas_auto_open_panel', bseas_auto_open_panel);
        GM_setValue('bseas_auto_open_tab', bseas_auto_open_tab);
        GM_setValue('bseas_detail_level', bseas_detail_level);
        GM_setValue('bseas_disable_api', bseas_disable_api);
        GM_setValue('bseas_panel_pos_preset', bseas_panel_pos_preset);
        GM_setValue('bseas_opinion_comments_count', bseas_opinion_comments_count);
        GM_setValue('bseas_confirm_enabled', bseas_confirm_enabled);
        GM_setValue('bseas_confirm_chars', bseas_confirm_chars);
        GM_setValue('bseas_ai_evaluation', bseas_ai_evaluation);
        GM_setValue('bseas_force_eval', bseas_force_eval);
        GM_setValue('bseas_mindmap', bseas_mindmap);
        GM_setValue('bseas_opinion_chart', bseas_opinion_chart);
        GM_setValue('bseas_panel_lock_size', bseas_panel_lock_size);
        GM_setValue('bseas_update_mode', bseas_update_mode);
        // 仅当用户主动更改预设位置时才清除手动拖拽位置，避免保存其他设置丢失拖拽结果
        if (bseas_panel_pos_preset !== prevPosPreset) GM_deleteValue('bseas_panel_position');
    }
    function bindEvents(c) {
        const panel = c.querySelector('.bseas-panel');
        const triggerBtn = c.querySelector('.bseas-trigger-btn');
        panel.addEventListener('click', e => e.stopPropagation());
        if (triggerBtn) {
            // 按钮位置仅在悬停进入、拖拽或窗口尺寸变化时改变，缓存矩形避免每次移动鼠标读取布局
            triggerBtn.addEventListener('mouseenter', () => { _triggerBtnRect = triggerBtn.getBoundingClientRect(); });
            triggerBtn.addEventListener('mousedown', () => { _triggerBtnRect = null; });
            triggerBtn.addEventListener('mousemove', (e) => {
                if (!_triggerBtnRect) _triggerBtnRect = triggerBtn.getBoundingClientRect();
                const r = _triggerBtnRect;
                triggerBtn.style.setProperty('--bseas-mx', ((e.clientX - r.left) / r.width * 100) + '%');
                triggerBtn.style.setProperty('--bseas-my', ((e.clientY - r.top) / r.height * 100) + '%');
            });
        }
        let _closeTimer = null;
        function closePanelWithAnim() {
            if (!panelVisible) return;
            panel.classList.add('hiding');
            clearIndicatorFade();
            if (_closeTimer) clearTimeout(_closeTimer);
            _closeTimer = setTimeout(() => {
                panelVisible = false;
                panel.classList.remove('show', 'hiding');
            }, 220);
        }
        triggerBtn.addEventListener('click', (e) => {
            if (triggerBtn._wasDragged) { triggerBtn._wasDragged = false; e.preventDefault(); e.stopPropagation(); return; }
            e.stopPropagation();
            if (panelVisible) { closePanelWithAnim(); }
            else {
                if (_closeTimer) { clearTimeout(_closeTimer); _closeTimer = null; }
                panelVisible = true;
                panel.classList.remove('hiding');
                panel.classList.add('show');
                scheduleIndicatorFade(panel);
                const _tb = panel.querySelector('.bseas-tab-body');
                if (_tb) _tb.classList.remove('anim-right', 'anim-left');
                updateTabBackTopHint();
                if (allSubtitles.length === 0) fetchAllSubtitles();
            }
        });
        if (_documentClickHandler) window.removeEventListener('click', _documentClickHandler, true);
        // 评论区等站内组件会在自身内部阻止事件冒泡，冒泡阶段收不到点击；
        // 改为在 window 捕获阶段监听，并沿合成路径判断点击是否落在面板内
        _documentClickHandler = e => {
            if (!panelVisible) return;
            const path = typeof e.composedPath === 'function' ? e.composedPath() : null;
            if (path ? path.includes(c) : c.contains(e.target)) return;
            if (path ? path.some(n => n && n.classList && n.classList.contains('bseas-edit-overlay')) : (e.target.closest && e.target.closest('.bseas-edit-overlay'))) return;
            closePanelWithAnim();
        };
        window.addEventListener('click', _documentClickHandler, true);
        c.querySelector('#bseas-source-toggle').addEventListener('click', (e) => {
            e.stopPropagation();
            sourceCollapsed = !sourceCollapsed;
            c.querySelector('#bseas-source-collapse')?.classList.toggle('open', !sourceCollapsed);
            c.querySelector('#bseas-source-arrow').classList.toggle('collapsed', sourceCollapsed);
            if (!sourceCollapsed) prefetchAllSubtitleBodies();
        });
        c.querySelectorAll('.bseas-tab').forEach(tab => tab.addEventListener('click', (e) => {
            e.stopPropagation();
            if (tab.dataset.tab === currentTab) { scrollContentToTop(); return; }
            switchTab(tab.dataset.tab);
        }));
        // 视频总结中的时间徽标：委托到标签内容容器，重绘后仍可点击
        c.querySelector('.bseas-tab-body')?.addEventListener('click', (e) => {
            const jumpBtn = e.target instanceof Element ? e.target.closest('.bseas-ai-time-jump') : null;
            if (!jumpBtn) return;
            e.preventDefault();
            e.stopPropagation();
            const sec = parseFloat(jumpBtn.dataset.time);
            if (Number.isFinite(sec)) seekToTime(sec);
        });
        c.querySelector('#bseas-refresh-btn').addEventListener('click', e => { e.stopPropagation(); if (!isLoading) fetchAllSubtitles(true); });
        c.querySelector('#bseas-settings-btn').addEventListener('click', e => { e.stopPropagation(); switchTab(currentTab === 'settings' ? 'preview' : 'settings'); });
        c.querySelector('#bseas-go-settings')?.addEventListener('click', e => { e.stopPropagation(); switchTab('settings'); });
        c.querySelector('#bseas-copy-btn').addEventListener('click', () => {
            if (isMultiPartVideo()) { openCopyScopeMenu(); return; }
            const t = getPlainSubtitleText(); if (t) { GM_setClipboard(t); showToast('✓ 已复制', 'success'); }
        });
        c.querySelector('#bseas-play-btn').addEventListener('click', e => { e.stopPropagation(); togglePlayMode(); });
        c.querySelector('#bseas-download-btn').addEventListener('click', e => { e.stopPropagation(); openDownloadMenu(); });
        bindTabBackTopHint();
        bindFollowExitScroll();
        bindPreviewAutoLoad();
        bindResizeEdgeSegs();
        c.querySelector('#bseas-s-cancel')?.addEventListener('click', (e) => { e.stopPropagation(); switchTab('preview'); });
        c.querySelector('#bseas-s-save')?.addEventListener('click', (e) => {
            e.stopPropagation();
            saveSettings();
            showToast('✓ 设置已保存', 'success');
            switchTab('preview');
            panelVisible = false;
            if (playModeActive) stopPlayMode();
            if (followModeActive) stopFollowMode();
            document.querySelector('.bseas-container')?.remove();
            createUI();
            setTimeout(() => fetchAllSubtitles(true), 200);
        });
    }
    function downloadSubtitle(format) {
        const text = format === 'srt' ? getSRTText() : getFormattedTextForDownload();
        if (!text) return;
        const title = sanitizeFilename(getVideoTitle());
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
        a.download = `${title}.${format}`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        showToast(`✓ ${format.toUpperCase()}下载成功`, 'success');
    }
    function openCopyScopeMenu() {
        if (!currentSubtitleData?.body?.length) { showToast('请先选择字幕', 'warning'); return; }
        const existing = document.querySelector('.bseas-edit-overlay.bseas-copy-overlay') || document.querySelector('.bseas-edit-overlay.bseas-dl-overlay');
        if (existing) return;
        const overlay = document.createElement('div');
        overlay.className = 'bseas-edit-overlay bseas-copy-overlay';
        safeSetInnerHTML(overlay, `<div class="bseas-edit-modal" style="max-width:380px;"><div class="bseas-edit-modal-header"><span>复制字幕</span></div><div class="bseas-edit-modal-body" style="padding:20px;"><div class="bseas-dl-format-group"><label class="bseas-dl-option checked"><input type="radio" name="bseas-copy-scope" value="current" checked><span class="bseas-dl-option-content"><span class="bseas-dl-option-title">当前分集</span><span class="bseas-dl-option-desc">仅复制当前正在观看的分集字幕</span></span></label><label class="bseas-dl-option"><input type="radio" name="bseas-copy-scope" value="all"><span class="bseas-dl-option-content"><span class="bseas-dl-option-title">全部分集</span><span class="bseas-dl-option-desc">包含全部分集字幕</span></span></label></div></div><div class="bseas-edit-modal-footer"><button class="bseas-edit-modal-btn cancel">取消</button><button class="bseas-edit-modal-btn save" id="bseas-copy-confirm">复制</button></div></div>`);
        document.body.appendChild(overlay);
        overlay.querySelectorAll('input[name="bseas-copy-scope"]').forEach(r => r.addEventListener('change', () => {
            overlay.querySelectorAll('.bseas-dl-option').forEach(o => o.classList.remove('checked'));
            r.closest('.bseas-dl-option').classList.add('checked');
        }));
        const closeCopy = () => {
            const modal = overlay.querySelector('.bseas-edit-modal');
            if (modal) { modal.classList.add('closing'); overlay.classList.add('closing'); setTimeout(() => overlay.remove(), 200); }
            else overlay.remove();
            document.removeEventListener('keydown', escHandler);
        };
        overlay.querySelector('.bseas-edit-modal-btn.cancel').addEventListener('click', closeCopy);
        overlay.querySelector('#bseas-copy-confirm').addEventListener('click', async () => {
            const checked = overlay.querySelector('input[name="bseas-copy-scope"]:checked');
            const scope = checked ? checked.value : 'current';
            closeCopy();
            if (scope === 'all') { copyAllPartsText(); return; }
            const t = getPlainSubtitleText();
            if (t) { GM_setClipboard(t); showToast('✓ 已复制', 'success'); }
        });
        overlay.addEventListener('click', e => { if (e.target === overlay) closeCopy(); });
        const escHandler = e => { if (e.key === 'Escape') closeCopy(); };
        document.addEventListener('keydown', escHandler);
    }
    async function copyAllPartsText() {
        if (isFetchingAllParts) { showToast('正在获取全部P字幕，请稍候', 'warning'); return; }
        isFetchingAllParts = true;
        try {
            const results = await fetchAllPartsSubtitles();
            if (!results) { showToast('视频已切换，本次获取已中断', 'warning'); return; }
            const text = buildAllPartsText(results, false);
            const validCount = results.filter(r => r.body?.length).length;
            if (text.trim()) { GM_setClipboard(text); showToast(`✓ 已复制全部${validCount}P字幕`, 'success'); }
            else showToast('未获取到字幕内容', 'warning');
        } finally { isFetchingAllParts = false; }
    }
    async function downloadAllPartsSubtitle() {
        if (isFetchingAllParts) { showToast('正在获取全部P字幕，请稍候', 'warning'); return; }
        isFetchingAllParts = true;
        try {
            const results = await fetchAllPartsSubtitles();
            if (!results) { showToast('视频已切换，本次获取已中断', 'warning'); return; }
            const text = buildAllPartsText(results, downloadShowTimestamps);
            if (!text.trim()) { showToast('未获取到字幕内容', 'warning'); return; }
            const title = sanitizeFilename(getVideoTitle());
            const a = document.createElement('a');
            a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
            a.download = `${title}_全部P.txt`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 1000);
            showToast('✓ 全部P TXT下载成功', 'success');
        } finally { isFetchingAllParts = false; }
    }
    function openDownloadMenu() {
        if (!currentSubtitleData?.body?.length) { showToast('请先选择字幕', 'warning'); return; }
        const existing = document.querySelector('.bseas-edit-overlay.bseas-dl-overlay') || document.querySelector('.bseas-edit-overlay.bseas-copy-overlay');
        if (existing) return;
        const overlay = document.createElement('div');
        overlay.className = 'bseas-edit-overlay bseas-dl-overlay';
        const allPRow = isMultiPartVideo() ? `<div class="bseas-dl-ts-row" id="bseas-dl-allp-row"><label class="bseas-dl-ts-label"><input type="checkbox" id="bseas-dl-allp"><span>包含所有分集</span></label></div>` : '';
        safeSetInnerHTML(overlay, `<div class="bseas-edit-modal" style="max-width:380px;"><div class="bseas-edit-modal-header"><span>下载字幕</span></div><div class="bseas-edit-modal-body" style="padding:20px;"><div class="bseas-dl-format-group"><label class="bseas-dl-option checked"><input type="radio" name="bseas-dl-format" value="txt" checked><span class="bseas-dl-option-content"><span class="bseas-dl-option-title">TXT 纯文本</span><span class="bseas-dl-option-desc">纯文字内容，便于阅读和复制</span></span></label><label class="bseas-dl-option"><input type="radio" name="bseas-dl-format" value="srt"><span class="bseas-dl-option-content"><span class="bseas-dl-option-title">SRT 字幕文件</span><span class="bseas-dl-option-desc">带时间轴，适合视频播放器加载</span></span></label></div>${allPRow}<div class="bseas-dl-ts-row" id="bseas-dl-ts-row"><label class="bseas-dl-ts-label"><input type="checkbox" id="bseas-dl-ts" ${downloadShowTimestamps ? 'checked' : ''}><span>包含时间戳</span></label></div></div><div class="bseas-edit-modal-footer"><button class="bseas-edit-modal-btn cancel">取消</button><button class="bseas-edit-modal-btn save" id="bseas-dl-confirm">下载</button></div></div>`);
        document.body.appendChild(overlay);
        const tsRow = overlay.querySelector('#bseas-dl-ts-row');
        const allPRowEl = overlay.querySelector('#bseas-dl-allp-row');
        const updateTsVisibility = () => {
            const checked = overlay.querySelector('input[name="bseas-dl-format"]:checked');
            if (!checked) return;
            tsRow.classList.toggle('hidden', checked.value === 'srt');
            if (allPRowEl) allPRowEl.classList.toggle('hidden', checked.value !== 'txt');
        };
        overlay.querySelectorAll('input[name="bseas-dl-format"]').forEach(r => r.addEventListener('change', () => {
            overlay.querySelectorAll('.bseas-dl-option').forEach(o => o.classList.remove('checked'));
            r.closest('.bseas-dl-option').classList.add('checked');
            updateTsVisibility();
        }));
        updateTsVisibility();
        overlay.querySelector('#bseas-dl-ts').addEventListener('change', e => {
            downloadShowTimestamps = e.target.checked;
            GM_setValue('bseas_download_show_timestamps', downloadShowTimestamps);
        });
        const closeDl = () => {
            const modal = overlay.querySelector('.bseas-edit-modal');
            if (modal) { modal.classList.add('closing'); overlay.classList.add('closing'); setTimeout(() => overlay.remove(), 200); }
            else overlay.remove();
            document.removeEventListener('keydown', escHandler);
        };
        overlay.querySelector('.bseas-edit-modal-btn.cancel').addEventListener('click', closeDl);
        overlay.querySelector('#bseas-dl-confirm').addEventListener('click', () => {
            const checked = overlay.querySelector('input[name="bseas-dl-format"]:checked');
            const fmt = checked ? checked.value : 'txt';
            const allPChecked = !!overlay.querySelector('#bseas-dl-allp')?.checked;
            closeDl();
            if (fmt === 'txt' && allPChecked) { downloadAllPartsSubtitle(); return; }
            downloadSubtitle(fmt);
        });
        overlay.addEventListener('click', e => { if (e.target === overlay) closeDl(); });
        const escHandler = e => { if (e.key === 'Escape') closeDl(); };
        document.addEventListener('keydown', escHandler);
    }

    let playModeActive = false;
    let playToastEl = null;
    let _playToastLastHtml = '';
    let playCtrlEl = null;
    let playTimeupdateHandler = null;
    let playSecondSubtitle = null;
    let playOverlayEscHandler = null;
    let playVideoRef = null;
    let playOpacity = GM_getValue('bseas_play_opacity', 0.72);
    let playFontSize = GM_getValue('bseas_play_fontsize', 19);
    let playPosition = GM_getValue('bseas_play_position', '11%');
    let _playPreviewEl = null, _playPreviewMove = null, _playPreviewUp = null;
    let _playToastMove = null, _playToastUp = null;
    function isWebFullscreen() {
        return !!(document.querySelector('#bilibili-player.webfullscreen') || document.querySelector('.bpx-player-container--web-fullscreen') || document.querySelector('.bpx-player-container[data-screen="web"]'));
    }
    function enterWebFullscreen() {
        if (isWebFullscreen()) return;
        const sels = ['.bpx-player-ctrl-btn[data-screen="web"]', '.bpx-player-ctrl-web', '.squirtle-video-webfullscreen', '.bpx-player-ctrl-btn.bili-web-fullscreen', '[data-screen="web"]'];
        for (const s of sels) { const b = document.querySelector(s); if (b) { b.click(); return; } }
        try {
            const xp = '/html/body/div[2]/div[2]/div[1]/div[2]/div[2]/div/div/div[1]/div[1]/div[13]/div[2]/div[2]/div[3]/div[8]/div[1]';
            const r = document.evaluate(xp, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
            const n = r && r.singleNodeValue; if (n) { n.click(); }
        } catch (e) {}
    }
    function togglePlayMode() {
        if (playModeActive) { stopPlayMode(); return; }
        // 跟随中再次点击播放键 = 取消跟随（与“播放”互斥）
        if (followModeActive) { stopFollowMode(); return; }
        if (!currentSubtitleData?.body?.length) { showToast('请先选择字幕', 'warning'); return; }
        const video = document.querySelector('#bilibili-player video') || document.querySelector('video');
        if (!video) { showToast('未找到视频元素', 'warning'); return; }
        showPlayGuide(video);
    }
    function showPlayGuide(video) {
        const existing = document.querySelector('.bseas-play-guide-overlay');
        if (existing) { if (playOverlayEscHandler) { document.removeEventListener('keydown', playOverlayEscHandler); playOverlayEscHandler = null; } if (_playPreviewMove) document.removeEventListener('mousemove', _playPreviewMove); if (_playPreviewUp) document.removeEventListener('mouseup', _playPreviewUp); if (_playPreviewEl) _playPreviewEl.remove(); _playPreviewEl = _playPreviewMove = _playPreviewUp = null; existing.remove(); }
        const overlay = document.createElement('div');
        overlay.className = 'bseas-edit-overlay bseas-play-guide-overlay';
        const allOpts = allSubtitles.slice();
        const zhSub = allOpts.find(s => /^zh/i.test(s.lan) || /[\u4e00-\u9fa5]/.test(s.lan_doc || ''));
        const defaultFirstId = zhSub ? zhSub.id : (allOpts[0] ? allOpts[0].id : '');
        const otherOpts = allOpts.filter(s => String(s.id) !== String(defaultFirstId));
        const makeOpt = (s) => `<option value="${escapeHtml(String(s.id))}">${escapeHtml(s.lan_doc || s.lan || '')}</option>`;
        safeSetInnerHTML(overlay, `<div class="bseas-play-guide"><div class="bseas-play-guide-title">播放模式</div><div class="bseas-play-guide-desc" id="bseas-play-guide-desc">建议进入「网页全屏」（非全屏），悬浮控件可漂浮在视频上方。</div><div class="bseas-play-guide-row" id="bseas-play-mode-row"><span class="bseas-play-guide-label">播放方式</span><div class="bseas-play-mode-group"><label class="bseas-play-mode-option checked"><input type="radio" name="bseas-play-mode" value="overlay" checked><span>视频下显示字幕</span></label><label class="bseas-play-mode-option"><input type="radio" name="bseas-play-mode" value="follow"><span>跟随视频</span></label></div></div><div id="bseas-play-style-rows"><div class="bseas-play-guide-row"><span class="bseas-play-guide-label">第一语言</span><select id="bseas-play-first">${allOpts.map(makeOpt).join('')}</select></div><div class="bseas-play-guide-row"><span class="bseas-play-guide-label">第二语言</span><select id="bseas-play-second"><option value="">关闭</option>${otherOpts.map(makeOpt).join('')}</select></div><div class="bseas-play-guide-row"><span class="bseas-play-guide-label">底色透明度</span><div class="bseas-play-guide-slider"><input type="range" id="bseas-play-opacity" min="0" max="1" step="0.05" value="${playOpacity}"><span id="bseas-play-opacity-val">${Math.round(playOpacity * 100)}%</span></div></div><div class="bseas-play-guide-row"><span class="bseas-play-guide-label">文字大小</span><div class="bseas-play-guide-slider"><input type="range" id="bseas-play-fontsize" min="12" max="36" step="1" value="${playFontSize}"><span id="bseas-play-fontsize-val">${playFontSize}px</span></div></div></div><div class="bseas-play-guide-btns"><button class="bseas-edit-modal-btn cancel" id="bseas-play-guide-cancel">取消</button><button class="bseas-edit-modal-btn save" id="bseas-play-guide-go">开始播放</button></div></div>`);
        document.body.appendChild(overlay);
        const firstSel = overlay.querySelector('#bseas-play-first');
        if (firstSel) firstSel.value = String(defaultFirstId);
        const styleRows = overlay.querySelector('#bseas-play-style-rows');
        const descEl = overlay.querySelector('#bseas-play-guide-desc');
        const goBtnEl = overlay.querySelector('#bseas-play-guide-go');
        const getPlayMode = () => {
            const checked = overlay.querySelector('input[name="bseas-play-mode"]:checked');
            return checked ? checked.value : 'overlay';
        };
        const applyPlayMode = (animate) => {
            const mode = getPlayMode();
            if (styleRows) {
                if (animate) animateStyleRows(mode === 'follow');
                else styleRows.style.display = mode === 'follow' ? 'none' : '';
            }
            if (_playPreviewEl) _playPreviewEl.style.display = mode === 'follow' ? 'none' : '';
            if (descEl) descEl.textContent = mode === 'follow'
                ? '字幕浏览列表将跟随视频播放进度自动滚动并高亮当前字幕，可在浏览页查看。'
                : '建议进入「网页全屏」（非全屏），悬浮控件可漂浮在视频上方。';
            if (goBtnEl) goBtnEl.textContent = mode === 'follow' ? '开始跟随' : '开始播放';
        };
        // 播放方式切换动画：作用在样式行自身的高度与上边距上，按钮行随布局逐帧移动，
        // 避免「内容瞬时跳位、外框再动画」的抽搐感
        function animateStyleRows(collapsing) {
            const el = styleRows;
            if (!el) return;
            if (!el.animate) { el.style.display = collapsing ? 'none' : ''; return; }
            const fromHidden = el.style.display === 'none';
            // 记录当前视觉高度与上边距（动画进行中即为动画当前值），作为新动画起点，反向切换时不跳变
            const curH = fromHidden ? 0 : el.offsetHeight;
            const curMt = fromHidden ? 0 : (parseFloat(getComputedStyle(el).marginTop) || 0);
            if (el._rowsAnim) { try { el._rowsAnim.cancel(); } catch (e) { /* 已结束 */ } el._rowsAnim = null; }
            if (collapsing) {
                if (fromHidden || curH <= 0) return;
                el.style.overflow = 'hidden';
                const anim = el.animate(
                    [{ height: curH + 'px', marginTop: curMt + 'px' }, { height: '0px', marginTop: '0px' }],
                    { duration: 220, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' }
                );
                el._rowsAnim = anim;
                anim.addEventListener('finish', () => {
                    el.style.display = 'none';
                    el.style.overflow = '';
                    el._rowsAnim = null;
                });
            } else {
                if (!fromHidden && curH <= 0) return;
                el.style.display = '';
                const toH = el.offsetHeight;
                if (toH <= 0) return;
                if (curH === toH && curMt >= 16) { el.style.overflow = ''; return; }
                el.style.overflow = 'hidden';
                const anim = el.animate(
                    [{ height: curH + 'px', marginTop: curMt + 'px' }, { height: toH + 'px', marginTop: '16px' }],
                    { duration: 220, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' }
                );
                el._rowsAnim = anim;
                anim.addEventListener('finish', () => {
                    el.style.overflow = '';
                    el._rowsAnim = null;
                });
            }
        }
        overlay.querySelectorAll('input[name="bseas-play-mode"]').forEach(r => r.addEventListener('change', () => {
            overlay.querySelectorAll('.bseas-play-mode-option').forEach(o => o.classList.remove('checked'));
            r.closest('.bseas-play-mode-option').classList.add('checked');
            applyPlayMode(true);
        }));
        const secondSel = overlay.querySelector('#bseas-play-second');
        const rebuildSecondOpts = () => {
            if (!firstSel || !secondSel) return;
            const curFirst = firstSel.value;
            const curSecond = secondSel.value;
            const opts = allOpts.filter(s => String(s.id) !== String(curFirst));
            secondSel.innerHTML = `<option value="">关闭</option>${opts.map(makeOpt).join('')}`;
            if (opts.some(s => String(s.id) === String(curSecond))) secondSel.value = curSecond;
        };
        if (firstSel) firstSel.addEventListener('change', rebuildSecondOpts);
        const opacityInput = overlay.querySelector('#bseas-play-opacity');
        const opacityVal = overlay.querySelector('#bseas-play-opacity-val');
        const fontsizeInput = overlay.querySelector('#bseas-play-fontsize');
        const fontsizeVal = overlay.querySelector('#bseas-play-fontsize-val');
        const previewEl = document.createElement('div');
        previewEl.className = 'bseas-play-preview';
        previewEl.style.cssText = `position:fixed;bottom:${playPosition};left:50%;transform:translateX(-50%);background:rgba(0,0,0,${playOpacity});backdrop-filter:blur(8px) saturate(140%);-webkit-backdrop-filter:blur(8px) saturate(140%);color:#fff;padding:10px 28px;border-radius:10px;font-size:${playFontSize}px;font-weight:500;z-index:100040;white-space:nowrap;transition:background 0.15s, font-size 0.15s, bottom 0.15s;box-shadow:0 4px 20px rgba(0,0,0,0.3);border:1px solid rgba(255,255,255,0.1);`;
        previewEl.textContent = '示例字幕预览效果';
        document.body.appendChild(previewEl);
        _playPreviewEl = previewEl;
        applyPlayMode();
        let pvDragging = false, pvStartY = 0, pvStartBottom = 0;
        const onPreviewMove = (e) => {
            if (!pvDragging) return;
            let nb = pvStartBottom - (e.clientY - pvStartY);
            nb = Math.max(24, Math.min(window.innerHeight - 80, nb));
            previewEl.style.bottom = nb + 'px';
        };
        const onPreviewUp = () => {
            if (!pvDragging) return;
            pvDragging = false;
            previewEl.classList.remove('no-transition');
            document.body.style.userSelect = '';
            const bpx = parseFloat(getComputedStyle(previewEl).bottom) || 0;
            playPosition = (bpx / window.innerHeight * 100).toFixed(1) + '%';
            GM_setValue('bseas_play_position', playPosition);
        };
        previewEl.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            e.preventDefault(); e.stopPropagation();
            pvDragging = true;
            previewEl.classList.add('no-transition');
            pvStartY = e.clientY;
            pvStartBottom = parseFloat(getComputedStyle(previewEl).bottom) || 0;
            document.body.style.userSelect = 'none';
        });
        document.addEventListener('mousemove', onPreviewMove);
        document.addEventListener('mouseup', onPreviewUp);
        _playPreviewMove = onPreviewMove; _playPreviewUp = onPreviewUp;
        const updatePreview = () => { previewEl.style.background = `rgba(0,0,0,${opacityInput.value})`; previewEl.style.fontSize = fontsizeInput.value + 'px'; };
        opacityInput.addEventListener('input', () => { opacityVal.textContent = Math.round(opacityInput.value * 100) + '%'; updatePreview(); });
        fontsizeInput.addEventListener('input', () => { fontsizeVal.textContent = fontsizeInput.value + 'px'; updatePreview(); });
        let guideCancelled = false;
        const closeGuide = (byUser) => { if (byUser) guideCancelled = true; document.removeEventListener('keydown', playOverlayEscHandler); playOverlayEscHandler = null; document.removeEventListener('mousemove', onPreviewMove); document.removeEventListener('mouseup', onPreviewUp); _playPreviewEl = _playPreviewMove = _playPreviewUp = null; previewEl.classList.add('closing'); overlay.querySelector('.bseas-play-guide')?.classList.add('closing'); overlay.classList.add('closing'); setTimeout(() => { previewEl.remove(); overlay.remove(); }, 200); };
        overlay.querySelector('#bseas-play-guide-cancel').addEventListener('click', () => closeGuide(true));
        overlay.querySelector('#bseas-play-guide-go').addEventListener('click', async (e) => {
            const goBtn = e.currentTarget;
            if (goBtn.disabled) return;
            goBtn.disabled = true;
            if (getPlayMode() === 'follow') {
                if (!currentSubtitleData?.body?.length) { showToast('请先选择字幕', 'warning'); goBtn.disabled = false; return; }
                closeGuide(false);
                if (currentTab !== 'preview') switchTab('preview');
                startFollowMode(video);
                return;
            }
            playOpacity = parseFloat(opacityInput.value);
            playFontSize = parseInt(fontsizeInput.value, 10);
            GM_setValue('bseas_play_opacity', playOpacity);
            GM_setValue('bseas_play_fontsize', playFontSize);
            const firstId = firstSel ? firstSel.value : '';
            const secondId = overlay.querySelector('#bseas-play-second').value;
            const firstSub = firstId ? allSubtitles.find(s => String(s.id) === String(firstId)) : currentSubtitleData;
            playSecondSubtitle = secondId ? allSubtitles.find(s => String(s.id) === String(secondId)) : null;
            if (playSecondSubtitle && !playSecondSubtitle.body?.length && playSecondSubtitle.subtitle_url) {
                playSecondSubtitle.body = await fetchSubtitleContent(playSecondSubtitle.subtitle_url);
            }
            if (guideCancelled) return;
            closeGuide(false);
            enterWebFullscreen();
            if (firstSub && !firstSub.body?.length && firstSub.subtitle_url) {
                setLoadingState(true);
                firstSub.body = await fetchSubtitleContent(firstSub.subtitle_url);
                setLoadingState(false);
            }
            if (!firstSub?.body?.length) { showToast('字幕内容加载失败，请重试', 'error'); return; }
            startPlayMode(video, firstSub);
        });
        overlay.addEventListener('click', e => { if (e.target === overlay) closeGuide(true); });
        playOverlayEscHandler = e => { if (e.key === 'Escape') closeGuide(true); };
        document.addEventListener('keydown', playOverlayEscHandler);
    }
    function startPlayMode(video, firstSub) {
        playModeActive = true;
        _playToastLastHtml = '';
        playVideoRef = video;
        const playBtn = document.getElementById('bseas-play-btn');
        if (playBtn) { playBtn.classList.remove('bseas-btn-secondary'); playBtn.classList.add('bseas-btn-primary'); }
        if (firstSub && firstSub !== currentSubtitleData) {
            currentSubtitleData = firstSub;
            selectedSubtitleId = firstSub.id;
        }
        playToastEl = document.createElement('div');
        playToastEl.className = 'bseas-play-toast empty';
        playToastEl.style.background = `rgba(0,0,0,${playOpacity})`;
        playToastEl.style.fontSize = playFontSize + 'px';
        playToastEl.style.bottom = playPosition;
        document.body.appendChild(playToastEl);
        let ptDragging = false, ptStartY = 0, ptStartBottom = 0;
        playToastEl.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            e.preventDefault(); e.stopPropagation();
            ptDragging = true;
            playToastEl.classList.add('no-transition');
            ptStartY = e.clientY;
            ptStartBottom = parseFloat(getComputedStyle(playToastEl).bottom) || 0;
            document.body.style.userSelect = 'none';
        });
        const onPtMove = (e) => {
            if (!ptDragging) return;
            let nb = ptStartBottom - (e.clientY - ptStartY);
            nb = Math.max(24, Math.min(window.innerHeight - 80, nb));
            playToastEl.style.bottom = nb + 'px';
        };
        const onPtUp = () => {
            if (!ptDragging) return;
            ptDragging = false;
            playToastEl.classList.remove('no-transition');
            document.body.style.userSelect = '';
            if (!playToastEl) return;
            const bpx = parseFloat(getComputedStyle(playToastEl).bottom) || 0;
            playPosition = (bpx / window.innerHeight * 100).toFixed(1) + '%';
            GM_setValue('bseas_play_position', playPosition);
        };
        document.addEventListener('mousemove', onPtMove);
        document.addEventListener('mouseup', onPtUp);
        _playToastMove = onPtMove; _playToastUp = onPtUp;
        playTimeupdateHandler = () => updatePlayToast(video);
        video.addEventListener('timeupdate', playTimeupdateHandler);
        updatePlayToast(video);
    }
    function updatePlayToast(video) {
        if (!playToastEl) return;
        const t = video.currentTime;
        const findLine = (data) => {
            if (!data?.body) return '';
            const item = data.body.find(it => t >= it.from && t <= it.to);
            return item ? (item.content || '') : '';
        };
        const line1 = findLine(currentSubtitleData);
        const line2 = playSecondSubtitle ? findLine(playSecondSubtitle) : '';
        if (!line1 && !line2) {
            playToastEl.classList.add('empty');
        } else {
            playToastEl.classList.remove('empty');
            let html = '';
            if (line1) html += `<div class="bseas-play-line1">${escapeHtml(line1)}</div>`;
            if (line2) html += `<div class="bseas-play-line2">${escapeHtml(line2)}</div>`;
            // 内容未变化时跳过 innerHTML 重写，减少timeupdate 周期内的无效 DOM 操作
            if (html !== _playToastLastHtml) {
                _playToastLastHtml = html;
                safeSetInnerHTML(playToastEl, html);
            }
        }
    }
    function stopPlayMode() {
        playModeActive = false;
        _playToastLastHtml = '';
        const playBtn = document.getElementById('bseas-play-btn');
        if (playBtn) { playBtn.classList.remove('bseas-btn-primary'); playBtn.classList.add('bseas-btn-secondary'); }
        if (playVideoRef && playTimeupdateHandler) playVideoRef.removeEventListener('timeupdate', playTimeupdateHandler);
        playVideoRef = null;
        playTimeupdateHandler = null;
        playSecondSubtitle = null;
        if (_playToastMove) { document.removeEventListener('mousemove', _playToastMove); _playToastMove = null; }
        if (_playToastUp) { document.removeEventListener('mouseup', _playToastUp); _playToastUp = null; }
        if (playToastEl) { playToastEl.remove(); playToastEl = null; }
        if (playCtrlEl) { playCtrlEl.remove(); playCtrlEl = null; }
    }

    let followModeActive = false;
    let followTimeupdateHandler = null;
    let followVideoRef = null;
    let followLastIdx = -1;
    // 程序化滚动标记：跟随定位/自动翻页期间置位，滚动退出逻辑据此区分“脚本滚动”与“用户滚动”
    let _followAutoScrolling = false;
    let _followAutoScrollTimer = 0;
    // 定位代次：分帧追加与 timeupdate 可能重叠，仅允许最新请求的位置生效
    let _followScrollGen = 0;
    let _followHighlightEl = null;
    function beginFollowAutoScroll() {
        _followAutoScrolling = true;
        if (_followAutoScrollTimer) clearTimeout(_followAutoScrollTimer);
        // 平滑滚动有上限时长，宽限后释放；期间新的定位会续期
        _followAutoScrollTimer = setTimeout(() => { _followAutoScrolling = false; _followAutoScrollTimer = 0; }, 1500);
    }
    // 跟随视频：作为「播放」的子功能，由播放弹窗选择后启动
    function startFollowMode(video) {
        if (followModeActive) stopFollowMode();
        followModeActive = true;
        followVideoRef = video;
        followLastIdx = -1;
        _followScrollGen++;
        // 跟随需按全量字幕定位，搜索过滤会导致错行，开启时自动退出搜索
        if (subtitleSearchKeyword) { clearSubtitleSearchUI(); updatePreviewList(); }
        const playBtn = document.getElementById('bseas-play-btn');
        if (playBtn) playBtn.classList.add('following');
        followTimeupdateHandler = () => scrollFollowToCurrent(video);
        video.addEventListener('timeupdate', followTimeupdateHandler);
        scrollFollowToCurrent(video);
        showToast('字幕跟随已开启', 'success');
    }
    function scrollFollowToCurrent(video) {
        if (!followModeActive || currentTab !== 'preview' || !panelVisible) return;
        const content = document.querySelector('.bseas-content');
        if (!content) return;
        const body = currentSubtitleData?.body;
        if (!body?.length) return;
        const t = video.currentTime;
        let idx = -1;
        for (let i = 0; i < body.length; i++) {
            if (t >= body[i].from && t <= body[i].to) { idx = i; break; }
        }
        if (idx === -1) {
            for (let i = body.length - 1; i >= 0; i--) {
                if (body[i].to < t) { idx = i; break; }
            }
        }
        if (idx === -1) idx = 0;
        if (idx === followLastIdx) return;
        followLastIdx = idx;
        // 目标字幕尚未渲染时按批增量追加，渲染完成后再定位滚动
        const gen = ++_followScrollGen;
        // 从定位开始即标记程序化滚动：覆盖分帧追加期与随后的平滑滚动期，
        // 避免触摸惯性残余滚动、滚动条拖动等落在追加窗口内被误判为用户滚动
        beginFollowAutoScroll();
        if (idx >= previewRenderedCount) ensurePreviewRendered(idx + 1, () => { if (gen === _followScrollGen) scrollFollowToItem(idx); });
        else scrollFollowToItem(idx);
    }
    function scrollFollowToItem(idx) {
        if (!followModeActive) return;
        const content = document.querySelector('.bseas-tab-body');
        const target = document.querySelector('#bseas-subtitle-list-container')?.children[idx];
        if (!content || !target) return;
        // 高亮元素用引用跟踪，避免每次定位都全量扫描列表
        if (_followHighlightEl && _followHighlightEl !== target) _followHighlightEl.classList.remove('current-follow');
        _followHighlightEl = target;
        target.classList.add('current-follow');
        const targetTop = target.offsetTop;
        const targetH = target.clientHeight;
        // 标记程序化滚动，避免自动翻页被退出逻辑判定为用户手动滚动
        beginFollowAutoScroll();
        content.scrollTo({
            top: targetTop - content.clientHeight / 2 + targetH / 2,
            behavior: 'smooth'
        });
    }
    function stopFollowMode() {
        followModeActive = false;
        const playBtn = document.getElementById('bseas-play-btn');
        if (playBtn) playBtn.classList.remove('following');
        if (followVideoRef && followTimeupdateHandler) followVideoRef.removeEventListener('timeupdate', followTimeupdateHandler);
        followVideoRef = null;
        followTimeupdateHandler = null;
        followLastIdx = -1;
        if (_followAutoScrollTimer) { clearTimeout(_followAutoScrollTimer); _followAutoScrollTimer = 0; }
        _followAutoScrolling = false;
        if (_followHighlightEl) { _followHighlightEl.classList.remove('current-follow'); _followHighlightEl = null; }
    }
    // 一键回顶：点击当前所在页标签即可回到顶部（用户主动离开当前位置，退出跟随）
    function scrollContentToTop() {
        const content = document.querySelector('.bseas-tab-body');
        if (!content) return;
        if (followModeActive) stopFollowMode();
        content.scrollTo({ top: 0, behavior: 'smooth' });
    }
    function updateTabBackTopHint() {
        const active = document.querySelector('.bseas-tab.active');
        if (!active) return;
        const content = document.querySelector('.bseas-tab-body');
        const scrolledDown = !!content && content.scrollTop > 200;
        active.title = scrolledDown ? '点击回到顶部' : '';
    }
    function bindTabBackTopHint() {
        const content = document.querySelector('.bseas-tab-body');
        if (!content || content._bseasTabHintBound) return;
        content._bseasTabHintBound = true;
        content.addEventListener('scroll', updateTabBackTopHint, { passive: true });
    }
    // 跟随模式下用户手动翻页/滚动时自动退出跟随：优先用输入事件判定，滚动事件仅作滚动条拖动的兜底
    function bindFollowExitScroll() {
        const content = document.querySelector('.bseas-tab-body');
        if (!content || content._bseasFollowExitBound) return;
        content._bseasFollowExitBound = true;
        const exitIfFollowing = () => {
            // 手动翻页/滚动时静默退出跟随
            if (followModeActive) stopFollowMode();
        };
        content.addEventListener('wheel', exitIfFollowing, { passive: true });
        content.addEventListener('touchmove', exitIfFollowing, { passive: true });
        content.addEventListener('keydown', (e) => {
            if (['PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key) || (e.key === ' ' && !e.repeat)) exitIfFollowing();
        });
        content.addEventListener('scroll', () => {
            // 程序化滚动（自动翻页/定位）进行中不视为用户滚动
            if (followModeActive && !_followAutoScrolling) exitIfFollowing();
        }, { passive: true });
    }
    // 右侧调整触发区与滚动条滑块的命中优先级：按滑块纵向范围拆为上下两段调整区，
    // 滑块上仅触发滚动条，其余位置（含滚动条轨道）触发边缘调整
    function bindResizeEdgeSegs() {
        const panel = document.querySelector('.bseas-panel');
        const topSeg = document.getElementById('bseas-rz-top');
        const bottomSeg = document.getElementById('bseas-rz-bottom');
        const tb = panel?.querySelector('.bseas-tab-body');
        if (!panel || !topSeg || !bottomSeg || !tb || topSeg._bseasSegBound) return;
        topSeg._bseasSegBound = true;
        let rafPending = false;
        const update = () => {
            if (!panel.isConnected) return;
            if (!panel.classList.contains('show')) {
                topSeg.style.top = '0px';
                topSeg.style.height = '100%';
                bottomSeg.style.top = '0px';
                bottomSeg.style.height = '0px';
                return;
            }
            const pRect = panel.getBoundingClientRect();
            if (!pRect.height) return;
            const tRect = tb.getBoundingClientRect();
            const maxScroll = tb.scrollHeight - tb.clientHeight;
            let bandTop, bandBottom;
            if (maxScroll <= 1) {
                bandTop = pRect.height;
                bandBottom = pRect.height;
            } else {
                // 滑块范围 = 轨道高度 × 可视比例，按 scrollTop 换算滑块偏移，上下各留 2px 缓冲
                const trackH = tRect.height;
                const thumbH = Math.max(20, (tb.clientHeight / tb.scrollHeight) * trackH);
                const thumbOffset = (tb.scrollTop / maxScroll) * (trackH - thumbH);
                bandTop = Math.max(0, tRect.top - pRect.top + thumbOffset - 2);
                bandBottom = Math.min(pRect.height, tRect.top - pRect.top + thumbOffset + thumbH + 2);
            }
            topSeg.style.top = '0px';
            topSeg.style.height = bandTop + 'px';
            bottomSeg.style.top = bandBottom + 'px';
            bottomSeg.style.height = (pRect.height - bandBottom) + 'px';
        };
        const schedule = () => {
            if (rafPending) return;
            rafPending = true;
            requestAnimationFrame(() => { rafPending = false; update(); });
        };
        const ro = new ResizeObserver(schedule);
        ro.observe(panel);
        ro.observe(tb);
        tb.addEventListener('scroll', schedule, { passive: true });
        const mo = new MutationObserver(schedule);
        mo.observe(tb, { childList: true, subtree: true });
    }
    // 浏览页滚动到底自动加载下一批字幕：rAF 节流，被动监听，避免每帧重复判定
    function bindPreviewAutoLoad() {
        const content = document.querySelector('.bseas-tab-body');
        if (!content || content._bseasAutoLoadBound) return;
        content._bseasAutoLoadBound = true;
        let scrollRafPending = false;
        content.addEventListener('scroll', () => {
            if (scrollRafPending) return;
            scrollRafPending = true;
            requestAnimationFrame(() => {
                scrollRafPending = false;
                maybeAutoLoadPreview();
            });
        }, { passive: true });
    }

    // ===================== 18. 文本格式化 =====================
    function getFormattedText() {
        if (!currentSubtitleData?.body) return '';
        return currentSubtitleData.body.map(it => textShowTimestamps ? `[${formatTimeWithMs(it.from)} - ${formatTimeWithMs(it.to)}] ${it.content}` : it.content).join('\n');
    }
    function getFormattedTextForDownload() {
        if (!currentSubtitleData?.body) return '';
        return currentSubtitleData.body.map(it => downloadShowTimestamps ? `[${formatTimeWithMs(it.from)} - ${formatTimeWithMs(it.to)}] ${it.content}` : it.content).join('\n');
    }
    function getSRTText() {
        if (!currentSubtitleData?.body) return '';
        return currentSubtitleData.body.map((it, index) => `${index + 1}\n${formatTimeForSRT(it.from)} --> ${formatTimeForSRT(it.to)}\n${it.content}\n`).join('\n');
    }
    function getTimestampedTextForAI() {
        if (!currentSubtitleData?.body) return '';
        return currentSubtitleData.body.map(it => `[${formatTime(it.from)} - ${formatTime(it.to)}] ${it.content}`).join('\n');
    }
    function getPlainSubtitleText() {
        if (!currentSubtitleData?.body) return '';
        return currentSubtitleData.body.map(it => it.content).join('\n');
    }
    function buildAllPartsText(results, withTimestamps) {
        return results.map(r => {
            const body = r.body || [];
            const lines = body.length ? body.map(it => withTimestamps ? `[${formatTimeWithMs(it.from)} - ${formatTimeWithMs(it.to)}] ${it.content}` : it.content).join('\n') : '（本P无字幕）';
            const header = r.part ? `【P${r.page} ${r.part}】` : `【P${r.page}】`;
            return `${header}\n${lines}`;
        }).join('\n\n\n');
    }
    function subtitleContainsAdKeyword() {
        if (!currentSubtitleData?.body) return false;
        const text = currentSubtitleData.body.map(it => it.content).join('\n');
        return AD_KEYWORD_RE.test(text);
    }

    // ===================== 19. UI 状态更新 =====================
    function updateDotState() {
        const dot = document.querySelector('.bseas-status-dot');
        if (!dot) return;
        const hasSubtitle = !!(currentSubtitleData?.body?.length);
        const hasSummary = !!getCachedSummary(currentVideoKey);
        if (!hasSubtitle) dot.className = 'bseas-status-dot';
        else if (hasSummary) dot.className = 'bseas-status-dot state-green';
        else dot.className = 'bseas-status-dot state-yellow';
    }
    function updateUI() {
        const info = document.querySelector('.bseas-subtitle-info');
        const copyBtn = document.querySelector('#bseas-copy-btn');
        const playBtn = document.querySelector('#bseas-play-btn');
        const dlBtn = document.querySelector('#bseas-download-btn');
        const sb = document.querySelector('#bseas-source-body');
        if (sb) {
            if (allSubtitles.length > 0) {
                const optsHtml = allSubtitles.map(s => {
                    let tag;
                    if (s.isUserEdited) {
                        tag = `<span class="bseas-tag ai bseas-tag-check"><svg viewBox="0 0 24 24" width="12" height="12"><path fill="currentColor" d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg></span>`;
                    } else if (s.id === 'ai-corrected') {
                        tag = (s.editMethod === 'manual'
                            ? `<span class="bseas-tag ai bseas-tag-check"><svg viewBox="0 0 24 24" width="12" height="12"><path fill="currentColor" d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg></span>`
                            : `<span class="bseas-tag ai bseas-tag-check"><svg viewBox="0 0 24 24" width="12" height="12"><path fill="currentColor" d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg></span>`);
                    } else {
                        tag = `<span class="bseas-tag ${s.isAI ? 'ai' : 'cc'}">${s.isAI ? 'AI' : 'CC'}</span>`;
                    }
                    const delBtn = s.isUserEdited ? `<span class="bseas-subtitle-del" data-del-id="${escapeHtml(s.id)}" title="删除此字幕"><svg viewBox="0 0 24 24" width="14" height="14"><path fill="currentColor" d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg></span>` : '';
                    return `<div class="bseas-subtitle-option ${s.id === selectedSubtitleId ? 'active' : ''}" data-id="${escapeHtml(s.id)}">${escapeHtml(s.lan_doc)}${tag}${delBtn}</div>`;
                }).join('');
                const showEditBtn = currentSubtitleData?.body?.length;
                const showCorrectBtn = currentSubtitleData?.body?.length && currentSubtitleData?.id !== 'ai-corrected' && !currentSubtitleData?.isUserEdited;
                let btnsHtml = '<div class="bseas-correct-btns">';
                if (showEditBtn) {
                    btnsHtml += `<div class="bseas-correct-op" id="bseas-edit-subtitle-btn"><svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg><span>编辑字幕</span></div>`;
                }
                if (showCorrectBtn) {
                    btnsHtml += `<div class="bseas-correct-op${bseas_disable_api ? ' disabled' : ''}" id="bseas-ai-correct-btn"${bseas_disable_api ? ' title="此功能在「禁用 API」启用时不可用"' : ''}><div class="bseas-correct-progress"></div><svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg><span>AI修正字幕</span></div>`;
                }
                btnsHtml += `<div class="bseas-correct-op" id="bseas-new-subtitle-btn"><svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/></svg><span>导入字幕</span></div>`;
                btnsHtml += '</div>';
                safeSetInnerHTML(sb, optsHtml + btnsHtml);
                sb.querySelectorAll('.bseas-subtitle-option[data-id]').forEach(o => o.addEventListener('click', (e) => {
                    if (e.target.closest('.bseas-subtitle-del')) return;
                    e.stopPropagation();
                    const s = allSubtitles.find(x => String(x.id) === String(o.dataset.id));
                    if (s) loadSubtitle(s);
                }));
                sb.querySelectorAll('.bseas-subtitle-del[data-del-id]').forEach(d => d.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const id = d.dataset.delId;
                    deleteUserSubtitleItem(currentVideoKey, id);
                    const idx = allSubtitles.findIndex(s => String(s.id) === String(id));
                    if (idx >= 0) allSubtitles.splice(idx, 1);
                    if (String(selectedSubtitleId) === String(id)) {
                        selectedSubtitleId = null;
                        currentSubtitleData = null;
                        if (allSubtitles.length > 0) loadSubtitle(allSubtitles[0]);
                        else updateUI();
                    } else {
                        updateUI();
                    }
                    showToast('已删除该字幕', 'success');
                }));
                document.getElementById('bseas-ai-correct-btn')?.addEventListener('click', (e) => { e.stopPropagation(); if (e.currentTarget.classList.contains('disabled')) return; runAICorrectSubtitle(); });
                document.getElementById('bseas-edit-subtitle-btn')?.addEventListener('click', (e) => { e.stopPropagation(); openSubtitleEditor(); });
                document.getElementById('bseas-new-subtitle-btn')?.addEventListener('click', (e) => { e.stopPropagation(); openSRTPasteDialog(); });
            } else {
                safeSetInnerHTML(sb, '<div style="color:var(--bseas-text-dim);font-size:13px;padding-bottom:8px;">未检测到可用字幕</div><div class="bseas-correct-btns"><div class="bseas-correct-op" id="bseas-new-subtitle-btn"><svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/></svg><span>导入字幕</span></div></div>');
                document.getElementById('bseas-new-subtitle-btn')?.addEventListener('click', (e) => { e.stopPropagation(); openSRTPasteDialog(); });
            }
        }
        if (currentSubtitleData?.body) {
            if (info) {
                const commentPart = hotComments.length >= MIN_OPINION_COMMENTS
                    ? `${hotComments.length} 条评论`
                    : `${hotComments.length} 条评论（不进行舆论分析）`;
                info.textContent = `成功解析 ${currentSubtitleData.body.length} 条字幕 · ${commentPart}`;
            }
            if (copyBtn) copyBtn.disabled = false;
            if (playBtn) playBtn.disabled = false;
            if (dlBtn) dlBtn.disabled = false;
        } else if (!isLoading) {
            if (info) info.textContent = allSubtitles.length === 0 ? '此视频暂无字幕' : '准备就绪';
        }
        updateDotState();
    }
    function updateContent() {
        const el = document.querySelector('.bseas-tab-body');
        if (!el) return;
        if (isLoading) { safeSetInnerHTML(el, '<div class="bseas-loading"><div class="bseas-spinner"></div><div>数据加载中...</div></div>'); return; }
        switch (currentTab) {
            case 'preview': renderPreviewTab(el); break;
            case 'ai': renderAITab(el); break;
            case 'text': renderTextTab(el); break;
            case 'settings': renderSettingsTab(el); break;
        }
    }

    // ===================== 20. 浏览页渲染 =====================
    function toHalfWidth(str) {
        return str.replace(/[\uFF01-\uFF5E\u3000]/g, function(ch) {
            if (ch === '\u3000') return ' ';
            return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0);
        });
    }
    function numberToChinese(num) {
        if (num === 0) return '零';
        if (num < 0) return '负' + numberToChinese(-num);
        const digits = ['零','一','二','三','四','五','六','七','八','九'];
        const units = [{v:1e8,u:'亿'},{v:1e4,u:'万'},{v:1e3,u:'千'},{v:1e2,u:'百'},{v:10,u:'十'}];
        let result = '', needZero = false;
        for (const {v, u} of units) {
            if (num >= v) {
                const n = Math.floor(num / v);
                if (needZero) { result += '零'; needZero = false; }
                result += (v === 10 && n === 1 && !result) ? u : (numberToChinese(n) + u);
                num = num % v;
            } else if (result) {
                needZero = true;
            }
        }
        if (num > 0) { if (needZero) result += '零'; result += digits[num]; }
        return result;
    }
    function chineseToNumber(str) {
        const digitMap = {'零':0,'一':1,'二':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9,'两':2};
        const unitMap = {'十':10,'百':100,'千':1000,'万':10000,'亿':100000000};
        let result = 0, current = 0;
        for (const ch of str) {
            if (ch in digitMap) {
                current = digitMap[ch];
            } else if (ch in unitMap) {
                if (current === 0) current = 1;
                if (ch === '万' || ch === '亿') {
                    result = (result + current) * unitMap[ch];
                    current = 0;
                } else {
                    result += current * unitMap[ch];
                    current = 0;
                }
            }
        }
        return result + current;
    }
    function isNumberMatch(content, keyword) {
        if (/^\d+$/.test(keyword)) {
            const chinese = numberToChinese(parseInt(keyword, 10));
            if (chinese && content.includes(chinese)) return true;
        }
        if (/^[零一二三四五六七八九十百千万亿两]+$/.test(keyword)) {
            const num = chineseToNumber(keyword);
            if (!isNaN(num) && num > 0 && content.includes(String(num))) return true;
        }
        return false;
    }
    function isPinyinMatch(content, keyword) {
        if (typeof pinyinPro === 'undefined') return false;
        if (!/^[a-z]+$/.test(keyword)) return false;
        try {
            const chineseChars = [...content].filter(ch => /[\u4e00-\u9fff]/.test(ch));
            if (chineseChars.length === 0) return false;
            const contentPinyin = pinyinPro.pinyin(chineseChars.join(''), { toneType: 'none' }).split(/\s+/);
            return contentPinyin.some(py => py === keyword || py.startsWith(keyword));
        } catch (e) { return false; }
    }
    function isHomophoneMatch(content, token) {
        if (typeof pinyinPro === 'undefined') return false;
        if (!/[\u4e00-\u9fff]/.test(token)) return false;
        try {
            const tokenPy = pinyinPro.pinyin(token, { toneType: 'none' }).trim();
            if (!tokenPy) return false;
            const chineseChars = [...content].filter(ch => /[\u4e00-\u9fff]/.test(ch));
            if (chineseChars.length === 0) return false;
            const contentPinyin = pinyinPro.pinyin(chineseChars.join(''), { toneType: 'none' }).split(/\s+/);
            return contentPinyin.some(py => py === tokenPy);
        } catch (e) { return false; }
    }
    function isTimeFormat(str) {
        return /^\d{1,2}[:：]\d{1,2}([:：]\d{1,2})?$/.test(str.trim());
    }
    function normalizeTimePattern(str) {
        const normalized = str.trim().replace(/：/g, ':');
        const parts = normalized.split(':').map(p => parseInt(p, 10));
        if (parts.length === 2) return `${parts[0]}:${parts[1].toString().padStart(2, '0')}`;
        if (parts.length === 3) { const totalSec = parts[0] * 3600 + parts[1] * 60 + parts[2]; return formatTime(totalSec); }
        return null;
    }
    function isTimeMatch(item, keyword) {
        if (!isTimeFormat(keyword)) return false;
        const pattern = normalizeTimePattern(keyword);
        if (!pattern) return false;
        const timeStr = formatTime(item.from) + ' ' + formatTime(item.to);
        return timeStr.includes(pattern);
    }
    function tokenizeExpanded(keyword) {
        const normalized = toHalfWidth(keyword).toLowerCase();
        const tokens = [];
        let buffer = '';
        for (const ch of normalized) {
            if (/[\u4e00-\u9fff]/.test(ch)) {
                if (buffer) { tokens.push(buffer); buffer = ''; }
                tokens.push(ch);
            } else if (/[a-z0-9:]/.test(ch)) {
                buffer += ch;
            } else {
                if (buffer) { tokens.push(buffer); buffer = ''; }
            }
        }
        if (buffer) tokens.push(buffer);
        return tokens;
    }
    function isExpandedTokenMatch(content, item, token) {
        if (content.includes(token)) return true;
        const isChinese = /[\u4e00-\u9fff]/.test(token);
        const isLatin = /^[a-z0-9]+$/.test(token);
        if (isChinese) {
            if (isHomophoneMatch(content, token)) return true;
            if (isNumberMatch(content, token)) return true;
        }
        if (isLatin) {
            if (isPinyinMatch(content, token)) return true;
            if (isNumberMatch(content, token)) return true;
        }
        if (isTimeMatch(item, token)) return true;
        return false;
    }
    function findHomophoneChars(content, token) {
        if (typeof pinyinPro === 'undefined') return [];
        if (!/[\u4e00-\u9fff]/.test(token)) return [];
        try {
            const tokenPy = pinyinPro.pinyin(token, { toneType: 'none' }).trim();
            if (!tokenPy) return [];
            const chars = [...content];
            const chineseChars = chars.filter(ch => /[\u4e00-\u9fff]/.test(ch));
            if (chineseChars.length === 0) return [];
            const contentPinyin = pinyinPro.pinyin(chineseChars.join(''), { toneType: 'none' }).split(/\s+/);
            const result = [];
            for (let i = 0; i < chineseChars.length; i++) {
                if (contentPinyin[i] === tokenPy) result.push(chineseChars[i]);
            }
            return result;
        } catch (e) { return []; }
    }
    function findPinyinChars(content, token) {
        if (typeof pinyinPro === 'undefined') return [];
        if (!/^[a-z]+$/.test(token)) return [];
        try {
            const chars = [...content];
            const chineseChars = chars.filter(ch => /[\u4e00-\u9fff]/.test(ch));
            if (chineseChars.length === 0) return [];
            const contentPinyin = pinyinPro.pinyin(chineseChars.join(''), { toneType: 'none' }).split(/\s+/);
            const result = [];
            for (let i = 0; i < chineseChars.length; i++) {
                const py = contentPinyin[i];
                if (py && (py === token || py.startsWith(token))) result.push(chineseChars[i]);
            }
            return result;
        } catch (e) { return []; }
    }
    function getNumberHighlightTexts(content, token) {
        const result = [];
        if (/^\d+$/.test(token)) {
            const chinese = numberToChinese(parseInt(token, 10));
            if (chinese && content.includes(chinese)) result.push(chinese);
        }
        if (/^[零一二三四五六七八九十百千万亿两]+$/.test(token)) {
            const num = chineseToNumber(token);
            if (!isNaN(num) && num > 0 && content.includes(String(num))) result.push(String(num));
            const digitMap = {'零':'0','一':'1','二':'2','三':'3','四':'4','五':'5','六':'6','七':'7','八':'8','九':'9','两':'2'};
            if (token in digitMap && content.includes(digitMap[token])) result.push(digitMap[token]);
        }
        return result;
    }
    function highlightKeyword(text, keyword) {
        if (!keyword) return escapeHtml(text);
        const normalizedText = toHalfWidth(text);
        if (!expandedSearch) {
            const keywords = keyword.split(/\s+/).filter(Boolean).map(kw =>
                toHalfWidth(kw).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
            );
            if (keywords.length === 0) return escapeHtml(normalizedText);
            const raw = normalizedText.replace(new RegExp(keywords.join('|'), 'gi'), m => `\x00${m}\x01`);
            return escapeHtml(raw).replace(/\x00/g, '<mark>').replace(/\x01/g, '</mark>');
        }
        const tokens = tokenizeExpanded(keyword);
        const highlightSet = new Set();
        const lowerContent = normalizedText.toLowerCase();
        for (const token of tokens) {
            if (lowerContent.includes(token)) highlightSet.add(token);
            const isChinese = /[\u4e00-\u9fff]/.test(token);
            const isLatin = /^[a-z0-9]+$/.test(token);
            if (isChinese) {
                findHomophoneChars(lowerContent, token).forEach(h => highlightSet.add(h));
                getNumberHighlightTexts(lowerContent, token).forEach(h => highlightSet.add(h));
            }
            if (isLatin) {
                findPinyinChars(lowerContent, token).forEach(h => highlightSet.add(h));
                getNumberHighlightTexts(lowerContent, token).forEach(h => highlightSet.add(h));
            }
        }
        if (highlightSet.size === 0) return escapeHtml(normalizedText);
        const highlights = Array.from(highlightSet).filter(h => h && h.length > 0).sort((a, b) => b.length - a.length);
        const escapedHighlights = highlights.map(h => h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        const raw = normalizedText.replace(new RegExp(escapedHighlights.join('|'), 'gi'), m => `\x00${m}\x01`);
        return escapeHtml(raw).replace(/\x00/g, '<mark>').replace(/\x01/g, '</mark>');
    }
    function highlightTime(item, keyword) {
        const fromStr = formatTime(item.from);
        const toStr = formatTime(item.to);
        let html = `${fromStr} → ${toStr}`;
        if (!expandedSearch || !keyword) return html;
        const tokens = tokenizeExpanded(keyword);
        for (const token of tokens) {
            if (isTimeFormat(token)) {
                const pattern = normalizeTimePattern(token);
                if (pattern) {
                    const escapedPattern = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                    html = html.replace(new RegExp(escapedPattern, 'gi'), m => `<mark>${m}</mark>`);
                }
            }
        }
        return html;
    }
    // 归一化（半角化）内容缓存：搜索过滤与高亮复用同一份结果，避免每次渲染重复正则处理
    const _normContentCache = new WeakMap();
    function getNormalizedContent(item) {
        let v = _normContentCache.get(item);
        if (v === undefined) { v = toHalfWidth(item.content); _normContentCache.set(item, v); }
        return v;
    }
    function filterSubtitles(body, forceMode) {
        if (!subtitleSearchKeyword) return body;
        const useExpanded = forceMode ? forceMode === 'expanded' : expandedSearch;
        if (!useExpanded) {
            const keywords = subtitleSearchKeyword.split(/\s+/).filter(Boolean).map(kw => toHalfWidth(kw).toLowerCase());
            if (keywords.length === 0) return body;
            return body.filter(it => {
                if (it.content.includes('\u266a') || it.content.includes('\u266b')) return false;
                const content = getNormalizedContent(it).toLowerCase();
                return keywords.every(kw => content.includes(kw));
            });
        }
        const tokens = tokenizeExpanded(subtitleSearchKeyword);
        if (tokens.length === 0) return body;
        return body.filter(it => {
            const content = getNormalizedContent(it).toLowerCase();
            return tokens.some(token => isExpandedTokenMatch(content, it, token));
        });
    }
    // 普通搜索高亮器每次渲染只编译一次，避免逐条字幕重复构建正则
    function compileKeywordHighlighter(keyword) {
        const keywords = keyword.split(/\s+/).filter(Boolean).map(kw => toHalfWidth(kw).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        if (keywords.length === 0) return null;
        const re = new RegExp(keywords.join('|'), 'gi');
        return (normalizedText) => escapeHtml(normalizedText.replace(re, m => `\x00${m}\x01`)).replace(/\x00/g, '<mark>').replace(/\x01/g, '</mark>');
    }
    function buildSubtitleItemsHtml(items) {
        const searching = !!subtitleSearchKeyword;
        const highlighter = searching && !expandedSearch ? compileKeywordHighlighter(subtitleSearchKeyword) : null;
        return items.map(it => {
            const jumpBtn = searching
                ? `<button class="bseas-jump-btn" data-time="${escapeHtml(it.from)}" title="取消搜索并跳转到此处"><svg viewBox="0 0 24 24"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z"/></svg></button>`
                : '';
            const stHtml = highlighter ? highlighter(getNormalizedContent(it)) : highlightKeyword(it.content, subtitleSearchKeyword);
            return `<div class="bseas-subtitle-item" data-time="${escapeHtml(it.from)}">${jumpBtn}<div class="bseas-ts">${highlightTime(it, subtitleSearchKeyword)}</div><div class="bseas-st">${stHtml}</div></div>`;
        }).join('');
    }
    function getPreviewFilteredList() {
        return filterSubtitles(currentSubtitleData?.body || []);
    }
    function updatePreviewSearchMeta(filtered) {
        const el = document.querySelector('.bseas-content');
        if (!el) return;
        const countEl = el.querySelector('.bseas-search-count');
        if (countEl) countEl.textContent = subtitleSearchKeyword ? `${filtered.length} 条` : '';
        const clearBtn = el.querySelector('#bseas-search-clear');
        if (clearBtn) clearBtn.style.display = subtitleSearchKeyword ? 'flex' : 'none';
    }
    function renderPreviewListEnd(filtered) {
        const endEl = document.querySelector('.bseas-content')?.querySelector('#bseas-list-end');
        if (!endEl) return;
        if (subtitleSearchKeyword && filtered.length === 0) {
            safeSetInnerHTML(endEl, '<div class="bseas-empty">未匹配到字幕</div>');
        } else if (previewRenderedCount >= filtered.length && filtered.length > PREVIEW_BATCH_SIZE) {
            safeSetInnerHTML(endEl, `<div class="bseas-list-end">已加载全部 ${filtered.length} 条</div>`);
        } else {
            safeSetInnerHTML(endEl, '');
        }
    }
    // 扩大搜索的差异计算较耗时（含拼音匹配），延迟到列表渲染之后执行，避免阻塞输入与滚动
    let _expandedHintTimer = 0;
    function scheduleExpandedSearchHint(filtered) {
        if (_expandedHintTimer) { clearTimeout(_expandedHintTimer); _expandedHintTimer = 0; }
        const actions = document.querySelector('.bseas-content')?.querySelector('#bseas-footer-actions');
        if (!actions) return;
        if (subtitleSearchKeyword && expandedSearch) {
            safeSetInnerHTML(actions, '<span id="bseas-restore-search" class="bseas-footer-action">恢复普通搜索</span>');
            return;
        }
        safeSetInnerHTML(actions, '');
        if (!subtitleSearchKeyword) return;
        const keyword = subtitleSearchKeyword;
        _expandedHintTimer = setTimeout(() => {
            _expandedHintTimer = 0;
            if (currentTab !== 'preview' || subtitleSearchKeyword !== keyword || expandedSearch) return;
            const body = currentSubtitleData?.body || [];
            const expandedResult = filterSubtitles(body, 'expanded');
            const isDifferent = expandedResult.length !== filtered.length || expandedResult.some((it, i) => it !== filtered[i]);
            if (!isDifferent) return;
            const actionsEl = document.querySelector('.bseas-content')?.querySelector('#bseas-footer-actions');
            if (actionsEl) safeSetInnerHTML(actionsEl, '<span id="bseas-expand-search" class="bseas-footer-action">扩大搜索</span>');
        }, 0);
    }
    // 全量重建：切换字幕、搜索条件变化、切换标签页时使用
    function renderPreviewListFull(filtered) {
        const el = document.querySelector('.bseas-content');
        if (!el || currentTab !== 'preview') return;
        const listContainer = el.querySelector('#bseas-subtitle-list-container');
        if (!listContainer) return;
        _previewRenderEpoch++;
        _previewChunking = false;
        // 切换字幕数据后从首批开始；同一数据重新渲染（切换标签页）则保留已加载进度
        if (_previewRenderedBody !== (currentSubtitleData?.body || null) || previewRenderedCount < 1 || previewRenderedCount > filtered.length) {
            previewRenderedCount = Math.min(PREVIEW_BATCH_SIZE, filtered.length);
        }
        _previewRenderedBody = currentSubtitleData?.body || null;
        safeSetInnerHTML(listContainer, buildSubtitleItemsHtml(filtered.slice(0, previewRenderedCount)));
        renderPreviewListEnd(filtered);
        scheduleExpandedSearchHint(filtered);
        updatePreviewSearchMeta(filtered);
    }
    // 增量追加：滚动到底自动加载与跟随模式扩展使用，避免整表重建
    function appendPreviewItems(filtered, endCount) {
        const listContainer = document.querySelector('#bseas-subtitle-list-container');
        if (!listContainer) return false;
        const newCount = Math.min(endCount, filtered.length);
        if (newCount <= previewRenderedCount) return false;
        const html = buildSubtitleItemsHtml(filtered.slice(previewRenderedCount, newCount));
        if (html) safeInsertAdjacentHTML(listContainer, 'beforeend', html);
        previewRenderedCount = newCount;
        renderPreviewListEnd(filtered);
        return true;
    }
    // 分帧追加大量项（如跳转到靠后的字幕），每帧最多一批，避免长任务卡顿
    function ensurePreviewRendered(count, done) {
        const filtered = getPreviewFilteredList();
        const target = Math.min(count, filtered.length);
        if (previewRenderedCount >= target) { if (done) done(); return; }
        const epoch = _previewRenderEpoch;
        _previewChunking = true;
        const step = () => {
            // 期间发生全量重建（切换字幕/导航/搜索变化）则中止，避免把过期条目写入新列表
            if (_previewRenderEpoch !== epoch) { _previewChunking = false; return; }
            if (!appendPreviewItems(filtered, previewRenderedCount + PREVIEW_BATCH_SIZE)) { _previewChunking = false; return; }
            if (previewRenderedCount < target) requestAnimationFrame(step);
            else { _previewChunking = false; if (done) done(); }
        };
        requestAnimationFrame(step);
    }
    function maybeAutoLoadPreview() {
        if (currentTab !== 'preview' || followModeActive || _previewChunking) return;
        const content = document.querySelector('.bseas-tab-body');
        if (!content || !document.querySelector('#bseas-subtitle-list-container')) return;
        if (content.scrollTop + content.clientHeight < content.scrollHeight - PREVIEW_AUTO_LOAD_THRESHOLD_PX) return;
        const filtered = getPreviewFilteredList();
        if (previewRenderedCount >= filtered.length) return;
        appendPreviewItems(filtered, previewRenderedCount + PREVIEW_BATCH_SIZE);
    }
    // 列表交互统一事件委托：不为每条字幕单独绑定监听器
    function onPreviewListClick(e) {
        const jumpBtn = e.target.closest('.bseas-jump-btn');
        if (jumpBtn) { e.stopPropagation(); jumpToSubtitleFromSearch(parseFloat(jumpBtn.dataset.time)); return; }
        const expandBtn = e.target.closest('#bseas-expand-search');
        if (expandBtn) {
            expandedSearch = true;
            previewRenderedCount = 0;
            if (followModeActive) stopFollowMode();
            updatePreviewList();
            scrollToPreviewTop();
            return;
        }
        const restoreBtn = e.target.closest('#bseas-restore-search');
        if (restoreBtn) {
            expandedSearch = false;
            previewRenderedCount = 0;
            if (followModeActive) stopFollowMode();
            updatePreviewList();
            scrollToPreviewTop();
            return;
        }
        const item = e.target.closest('.bseas-subtitle-item');
        if (item) { e.stopPropagation(); seekToTime(parseFloat(item.dataset.time)); }
    }
    // 清空字幕搜索并同步搜索框相关 UI
    function clearSubtitleSearchUI() {
        subtitleSearchKeyword = '';
        expandedSearch = false;
        previewRenderedCount = 0;
        const content = document.querySelector('.bseas-content');
        const searchInput = content?.querySelector('#bseas-subtitle-search');
        if (searchInput) searchInput.value = '';
        const countEl = content?.querySelector('.bseas-search-count');
        if (countEl) countEl.textContent = '';
        const clearBtn = content?.querySelector('#bseas-search-clear');
        if (clearBtn) clearBtn.style.display = 'none';
    }
    // 搜索结果跳转：取消搜索展示全部字幕，并滚动定位到目标字幕
    function jumpToSubtitleFromSearch(t) {
        if (isNaN(t)) return;
        const body = currentSubtitleData?.body || [];
        const idx = body.findIndex(it => it.from === t);
        if (idx === -1) return;
        clearSubtitleSearchUI();
        updatePreviewList();
        const locate = () => {
            requestAnimationFrame(() => {
                const contentEl = document.querySelector('.bseas-tab-body');
                const target = document.querySelector('#bseas-subtitle-list-container')?.children[idx];
                if (!contentEl || !target) return;
                target.classList.add('jump-flash');
                setTimeout(() => target.classList.remove('jump-flash'), 2500);
                contentEl.scrollTo({ top: target.offsetTop - contentEl.clientHeight / 2 + target.clientHeight / 2, behavior: 'smooth' });
            });
        };
        if (idx >= previewRenderedCount) ensurePreviewRendered(idx + 1, locate);
        else locate();
    }
    function scrollToPreviewTop() {
        const content = document.querySelector('.bseas-tab-body');
        if (content) content.scrollTop = 0;
    }
    function updatePreviewList() {
        renderPreviewListFull(getPreviewFilteredList());
    }
    // 字数统计依赖全量字幕，按数据引用缓存，避免每次切换标签页重复拼接大字符串
    let _previewCharStatsCache = { data: null, chars: 0, charsWithTs: 0 };
    function getPreviewCharStats(body) {
        if (_previewCharStatsCache.data === body) return _previewCharStatsCache;
        let chars = 0;
        for (const it of body) chars += it.content.length;
        _previewCharStatsCache = { data: body, chars, charsWithTs: getTimestampedTextForAI().length };
        return _previewCharStatsCache;
    }
    function renderPreviewTab(el) {
        if (!currentSubtitleData?.body?.length) { safeSetInnerHTML(el, '<div class="bseas-empty">未获取到字幕</div>'); return; }
        const body = currentSubtitleData.body;
        const filtered = filterSubtitles(body);
        const cnt = body.length;
        const dur = body[cnt - 1].to;
        const statsCache = getPreviewCharStats(body);
        const chars = statsCache.chars;
        const charsWithTs = statsCache.charsWithTs;
        const searchBox = `<div class="bseas-search-box"><span class="bseas-search-icon"><svg viewBox="0 0 24 24" width="18" height="18"><path fill="currentColor" d="M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg></span><input type="text" id="bseas-subtitle-search" class="bseas-search-input" placeholder="搜索字幕内容..." value="${escapeHtml(subtitleSearchKeyword)}"><span class="bseas-search-count">${subtitleSearchKeyword ? filtered.length + ' 条' : ''}</span><span class="bseas-search-clear" id="bseas-search-clear" style="${subtitleSearchKeyword ? '' : 'display:none;'}"><svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg></span></div>`;
        const stats = `<div class="bseas-stats"><div class="bseas-stat-item"><div class="bseas-stat-label">总条数</div><div class="bseas-stat-value">${cnt}</div></div><div class="bseas-stat-item"><div class="bseas-stat-label">总时长</div><div class="bseas-stat-value">${formatTime(dur)}</div></div><div class="bseas-stat-item ${showPreviewCharsWithTs ? 'bseas-stat-compact' : ''}" id="bseas-chars-toggle" style="cursor:pointer;" title="点击切换"><div class="bseas-stat-label"><span>${showPreviewCharsWithTs ? '总字数(带时间戳)' : '总字数'}</span></div><div class="bseas-stat-value">${showPreviewCharsWithTs ? charsWithTs : chars}</div></div></div>`;
        if (_previewRenderedBody !== body || previewRenderedCount < 1 || previewRenderedCount > filtered.length) {
            previewRenderedCount = Math.min(PREVIEW_BATCH_SIZE, filtered.length);
        }
        _previewRenderedBody = body;
        _previewRenderEpoch++;
        _previewChunking = false;
        safeSetInnerHTML(el, searchBox + stats + `<div id="bseas-subtitle-list-container">${buildSubtitleItemsHtml(filtered.slice(0, previewRenderedCount))}</div><div id="bseas-subtitle-footer" class="bseas-list-footer"><div id="bseas-list-end"></div><div id="bseas-footer-actions"></div></div>`);
        renderPreviewListEnd(filtered);
        scheduleExpandedSearchHint(filtered);
        const searchInput = el.querySelector('#bseas-subtitle-search');
        if (searchInput) {
            let debounceTimer;
            let isComposing = false;
            searchInput.addEventListener('compositionstart', () => { isComposing = true; });
            searchInput.addEventListener('compositionend', (e) => {
                isComposing = false;
                clearTimeout(debounceTimer);
                subtitleSearchKeyword = e.target.value.trim();
                previewRenderedCount = 0;
                expandedSearch = false;
                if (followModeActive) stopFollowMode();
                updatePreviewList();
            });
            searchInput.addEventListener('input', (e) => {
                if (isComposing) return;
                clearTimeout(debounceTimer);
                debounceTimer = setTimeout(() => {
                    subtitleSearchKeyword = e.target.value.trim();
                    previewRenderedCount = 0;
                    expandedSearch = false;
                    if (followModeActive) stopFollowMode();
                    updatePreviewList();
                }, 200);
            });
        }
        el.querySelector('#bseas-search-clear')?.addEventListener('click', () => {
            subtitleSearchKeyword = '';
            previewRenderedCount = 0;
            expandedSearch = false;
            const si = el.querySelector('#bseas-subtitle-search');
            if (si) si.value = '';
            updatePreviewList();
            if (si) si.focus();
        });
        el.querySelector('#bseas-chars-toggle')?.addEventListener('click', () => {
            showPreviewCharsWithTs = !showPreviewCharsWithTs;
            const item = el.querySelector('#bseas-chars-toggle');
            if (item) {
                item.classList.toggle('bseas-stat-compact', showPreviewCharsWithTs);
                const span = item.querySelector('.bseas-stat-label > span');
                span.textContent = showPreviewCharsWithTs ? '总字数(带时间戳)' : '总字数';
                item.querySelector('.bseas-stat-value').textContent = showPreviewCharsWithTs ? charsWithTs : chars;
            }
        });
        if (!el._bseasPreviewListBound) {
            el._bseasPreviewListBound = true;
            el.addEventListener('click', onPreviewListClick);
        }
    }

    // ===================== 21. AI 分析页渲染 =====================
    // 判断当前字幕是否为中文：优先看语言代码；手动导入/AI 修正字幕缺少语言代码时，按内容抽样统计
    function isChineseSubtitle() {
        const lan = String(currentSubtitleData?.lan || '').toLowerCase();
        if (lan === 'ai-zh' || lan.startsWith('zh')) return true;
        if (/^(en|ja|ko|fr|de|es|ru|pt|it|th|vi|id|ar|hi)([-_]|$)/.test(lan)) return false;
        const body = currentSubtitleData?.body;
        if (!Array.isArray(body) || !body.length) return true;
        let cjk = 0, kana = 0, hangul = 0, latin = 0;
        const step = Math.max(1, Math.floor(body.length / 300));
        for (let i = 0; i < body.length; i += step) {
            const s = String(body[i]?.content || '');
            for (const ch of s) {
                const c = ch.codePointAt(0);
                if (c >= 0x4e00 && c <= 0x9fff) cjk++;
                else if (c >= 0x3040 && c <= 0x30ff) kana++;
                else if (c >= 0xac00 && c <= 0xd7af) hangul++;
                else if ((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a)) latin++;
            }
        }
        if (kana > 0 || hangul > 0) return false;
        return cjk > 0 && cjk * 2 >= latin;
    }
    // 非中文字幕：生成前询问结果语言，返回 'zh'（中文）或 'source'（源语言），取消返回 null
    let langAskPending = false;
    function askOutputLanguage() {
        return new Promise(resolve => {
            const langName = String(currentSubtitleData?.lan_doc || '').trim() || '非中文';
            const overlay = document.createElement('div');
            overlay.className = 'bseas-edit-overlay bseas-lang-overlay';
            safeSetInnerHTML(overlay, `<div class="bseas-edit-modal bseas-lang-modal" role="dialog" aria-modal="true" aria-labelledby="bseas-lang-title"><div class="bseas-edit-modal-header"><span id="bseas-lang-title">AI 分析结果语言</span></div><div class="bseas-edit-modal-body bseas-lang-body"><div class="bseas-lang-desc">当前字幕为「${escapeHtml(langName)}」，希望 AI 分析结果使用哪种语言？</div><div class="bseas-dl-format-group"><label class="bseas-dl-option checked"><input type="radio" name="bseas-lang-choice" value="zh" checked><span class="bseas-dl-option-content"><span class="bseas-dl-option-title">中文</span><span class="bseas-dl-option-desc">分析结果以中文呈现</span></span></label><label class="bseas-dl-option"><input type="radio" name="bseas-lang-choice" value="source"><span class="bseas-dl-option-content"><span class="bseas-dl-option-title">源语言</span><span class="bseas-dl-option-desc">分析结果与字幕语言保持一致</span></span></label></div></div><div class="bseas-edit-modal-footer"><button class="bseas-edit-modal-btn cancel" data-act="cancel">取消</button><button class="bseas-edit-modal-btn save" data-act="ok">开始分析</button></div></div>`);
            document.body.appendChild(overlay);
            overlay.addEventListener('click', e => e.stopPropagation());
            const close = val => { overlay.remove(); document.removeEventListener('keydown', onKey, true); resolve(val); };
            const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(null); } };
            document.addEventListener('keydown', onKey, true);
            overlay.querySelectorAll('.bseas-dl-option').forEach(opt => opt.addEventListener('click', e => {
                e.preventDefault();
                overlay.querySelectorAll('.bseas-dl-option').forEach(o => o.classList.remove('checked'));
                opt.classList.add('checked');
                opt.querySelector('input').checked = true;
            }));
            overlay.querySelector('[data-act="cancel"]').addEventListener('click', () => close(null));
            overlay.querySelector('[data-act="ok"]').addEventListener('click', () => close(overlay.querySelector('input[name="bseas-lang-choice"]:checked')?.value || 'zh'));
            overlay.querySelector('.bseas-edit-modal-btn.save').focus();
        });
    }
    function renderAITab(el) {
        const hasSubtitle = !!(currentSubtitleData?.body?.length);
        const cachedPrompt = getCachedPrompt(currentVideoKey);
        const cachedSummary = getCachedSummary(currentVideoKey);
        const cachedQA = getCachedQA(currentVideoKey);
        // 优先使用本次会话的思考内容，刷新后回退到缓存中的记录
        const cachedReasoning = lastSummaryReasoning || getCachedReasoning(currentVideoKey);
        if (cachedSummary && (aiConversationHistory.length < 2 || aiConversationHistory[1]?.content !== cachedSummary)) {
            const fallbackPrompt = buildFullPrompt(getTimestampedTextForAI());
            const userPrompt = cachedPrompt || fallbackPrompt;
            aiConversationHistory = [
                { role: 'user', content: userPrompt, fullContent: userPrompt },
                { role: 'assistant', content: cachedSummary },
                ...cachedQA.flatMap(qa => [{ role: 'user', content: qa.q }, { role: 'assistant', content: qa.a }])
            ];
        }
        let html = '';
        if (!cachedSummary) {
            if (isGeneratingAI && !bseas_disable_api) {
                const streamHtml = currentStreamText ? '' : '<div class="bseas-loading"><div class="bseas-spinner"></div><div>生成中...</div></div>';
                html += `<div class="bseas-ai-result bseas-markdown stretch" id="bseas-stream-body">${streamHtml}</div>`;
            } else if (bseas_disable_api) {
                html += `<button class="bseas-ai-big-btn" id="bseas-copy-prompt-btn"><svg width="17" height="17" viewBox="0 0 24 24"><path fill="#ffffff" d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg> 复制AI提示词</button>`;
                if (!hasSubtitle) html += '<div class="bseas-empty" style="padding:40px 20px;">未获取到字幕，点击复制提示词进行舆情分析</div>';
            } else {
                html += `<button class="bseas-ai-big-btn" id="bseas-generate-btn" ${!bseas_api_key || isGeneratingAI ? 'disabled' : ''}><svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M4 8L12 16L20 8" stroke="#ffffff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg> ${isGeneratingAI ? '生成中...' : 'AI分析'}</button>`;
                if (bseas_confirm_enabled && getTimestampedTextForAI().length > bseas_confirm_chars) {
                    html += `<div style="text-align:center;font-size:14px;color:var(--bseas-text-dim);margin-top:-6px;margin-bottom:14px;">字幕文字量过多，可<span id="bseas-huge-copy-prompt" style="cursor:pointer;text-decoration:underline;color:var(--bseas-primary);">点此复制提示词</span></div>`;
                }
                html += '<div style="text-align:center;font-size:12px;color:var(--bseas-text-muted);margin-bottom:16px;margin-top:-8px;">AI生成内容可能有误，请核查</div>';
                if (!hasSubtitle) html += '<div class="bseas-empty" style="padding:40px 20px;">未获取到字幕，点击进行舆情分析</div>';
                if (!bseas_api_key) {
                    html += `<div class="bseas-noapi-box"><div class="bseas-noapi-title"><svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>未配置 API Key</div><div class="bseas-noapi-desc">您可以在设置中配置 API Key。您也可以在设置中选择禁用 API Key，改为复制提示词。</div></div>`;
                }
            }
        } else {
            const retryHtml = bseas_disable_api
                ? `<button class="bseas-retry-btn" id="bseas-copy-prompt-btn" title="复制AI提示词"><svg viewBox="0 0 24 24"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg></button>`
                : `<button class="bseas-retry-btn" id="bseas-retry-btn" title="重新生成" ${isGeneratingAI ? 'disabled' : ''}><svg viewBox="0 0 24 24"><path d="M17.65 6.35A7.958 7.958 0 0012 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0112 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg></button>`;
            if (showRawAIText) {
                const userText = cachedPrompt || (aiConversationHistory.length > 0 ? (aiConversationHistory[0].fullContent || aiConversationHistory[0].content) : '');
                const aiText = aiConversationHistory.length > 1 ? aiConversationHistory[1].content : cachedSummary;
                // 思考过程并入返回文本的最开头，以字符分隔行与正文区隔
                const rawAIText = (cachedReasoning ? `【思考过程】\n${cachedReasoning}\n\n====================\n\n` : '') + (aiText || '');
                html += `<div style="position:relative;"><div style="font-size:13px;font-weight:bold;color:var(--bseas-text);margin-bottom:8px;">发给AI的原始文本：</div><textarea class="bseas-text-area" readonly style="min-height:200px;font-family:monospace;font-size:13px;margin-bottom:16px;">${escapeHtml(userText)}</textarea><div style="font-size:13px;font-weight:bold;color:var(--bseas-text);margin-bottom:8px;">AI返回的原始文本：</div><textarea class="bseas-text-area" readonly style="min-height:200px;font-family:monospace;font-size:13px;">${escapeHtml(rawAIText)}</textarea></div>`;
            } else {
                const adData = lastAdCheckResult || extractAdSegments(cachedSummary);
                if (!lastAdCheckResult) lastAdCheckResult = adData;
                adSegments = adData.segments;
                if (adSegments.length > 0) { initProgressMark(); notifyAdDetected(); }
                if (adData.type === 'has_ad' && adSegments.length > 0) html += `<div class="bseas-sp-box status-found"><div class="bseas-sp-header"><span class="bseas-sp-title">${bseas_auto_skip_ad ? '广告已标记并将自动跳过' : '广告已标记'}</span><button class="bseas-sp-cancel" title="如果误判请点击此处">取消</button><button class="bseas-sp-skip" data-end="${adSegments[0].end}" title="广告时间 ${adSegments[0].startStr} - ${adSegments[0].endStr}">立即跳过</button></div></div>`;
                else if (adData.type === 'none') html += `<div class="bseas-sp-box status-none"><div class="bseas-sp-header"><span class="bseas-sp-icon">✓</span><span class="bseas-sp-title">未检测到视频植入广告</span></div></div>`;
                else html += `<div class="bseas-sp-box status-err"><div class="bseas-sp-header"><span class="bseas-sp-icon">⚠</span><span class="bseas-sp-title">广告时间段格式解析异常</span></div></div>`;
                const displaySummary = stripAdLine(cachedSummary);
                if (!bseas_disable_api && bseas_api_key && isCachedSummaryStale(currentVideoKey)) {
                    // 缓存结果由旧版本或旧设置生成，提示可点击重新生成（仅在可重新生成时提示）
                    html += `<div class="bseas-stale-hint" id="bseas-stale-hint" title="当前版本或设置与缓存结果生成时不一致"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v5"/><path d="M12 16h.01"/></svg><span>版本或设置变更，点击重新生成</span></div>`;
                }
                html += `<div style="position:relative;">${retryHtml}<div class="bseas-ai-result bseas-markdown" id="bseas-ai-result"></div></div>`;
                if (cachedQA.length) html += cachedQA.map(qa => `<div class="bseas-qa-item"><div class="bseas-qa-q">${ASK_ICON_SVG}<span>${escapeHtml(qa.q)}</span></div><div class="bseas-qa-a bseas-markdown bseas-qa-md"></div></div>`).join('');
                if (isGeneratingAI && currentFollowupQ) {
                    const followupHtml = currentFollowupText ? markdownToHtml(currentFollowupText) : '<div style="display:flex;align-items:center;gap:8px;color:var(--bseas-text-muted);"><span class="bseas-spinner" style="width:16px;height:16px;border-width:2px;"></span>正在解答...</div>';
                    html += `<div class="bseas-qa-item"><div class="bseas-qa-q">${ASK_ICON_SVG}<span>${escapeHtml(currentFollowupQ)}</span></div><div class="bseas-qa-a bseas-markdown" id="bseas-stream-followup-${currentGenerationId}">${followupHtml}</div></div>`;
                }
                if (!bseas_disable_api) {
                    html += `<div class="bseas-followup-section"><div class="bseas-followup-label"><svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2z"/></svg>追问</div><textarea class="bseas-followup-input" id="bseas-followup-input" placeholder="就视频内容提问" ${isGeneratingAI ? 'disabled' : ''}></textarea><button class="bseas-followup-btn" id="bseas-followup-btn" ${isGeneratingAI ? 'disabled' : ''}>${isGeneratingAI ? '生成中...' : '发送追问'}</button></div>`;
                }
            }
            html += `<div style="display:flex;justify-content:flex-end;margin-top:16px;margin-bottom:12px;"><label class="bseas-checkbox-label" style="font-size:13px;color:var(--bseas-text-muted);"><input type="checkbox" id="bseas-raw-toggle" ${showRawAIText ? 'checked' : ''}>查看原始文本</label></div>`;
        }
        safeSetInnerHTML(el, html);
        // 流式进行中切回本页时，按富文本渲染补齐舆论图/逻辑导图占位
        const streamingBody = currentStreamText ? el.querySelector('#bseas-stream-body') : null;
        if (streamingBody) renderAISummaryInto(streamingBody, currentStreamText, true);
        const aiResultEl = el.querySelector('#bseas-ai-result');
        if (aiResultEl) renderAISummaryInto(aiResultEl, stripAdLine(cachedSummary || ''));
        if (aiResultEl && cachedReasoning) aiResultEl.insertBefore(createThinkingBlock(cachedReasoning, 'done', false), aiResultEl.firstChild);
        el.querySelectorAll('.bseas-qa-md').forEach((qaEl, i) => { if (cachedQA[i]) renderMarkdownInto(qaEl, cachedQA[i].a); });
        document.getElementById('bseas-copy-prompt-btn')?.addEventListener('click', (e) => {
            e.stopPropagation();
            const fullPrompt = buildFullPrompt(getTimestampedTextForAI(), false);
            GM_setClipboard(fullPrompt);
            showToast('✓ 提示词已复制，请粘贴给AI工具', 'success');
        });
        document.getElementById('bseas-huge-copy-prompt')?.addEventListener('click', (e) => {
            e.stopPropagation();
            const fullPrompt = buildFullPrompt(getTimestampedTextForAI(), false);
            GM_setClipboard(fullPrompt);
            showToast('✓ 提示词已复制，请粘贴给AI工具', 'success');
        });
        async function doGenerate(e) {
            if (e) e.stopPropagation();
            if (bseas_disable_api) return;
            if (isGeneratingAI) return;
            if (!bseas_api_key) return;

            const subtitleText = getTimestampedTextForAI();
            // 非中文字幕：先确认结果语言，提示词据此要求输出中文或源语言
            let outputLang = 'source';
            if (currentSubtitleData?.body?.length && !isChineseSubtitle()) {
                if (langAskPending) return;
                langAskPending = true;
                try { outputLang = await askOutputLanguage(); } finally { langAskPending = false; }
                if (!outputLang) return;
            }
            if (bseas_confirm_enabled && subtitleText.length > bseas_confirm_chars) {
                if (!confirm(`字幕文字量过多（包含时间戳为 ${subtitleText.length} 字），调用AI分析可能会消耗较多 Tokens，是否继续？`)) return;
            }

            abortCurrentRequest();
            if (aiSummaryCache[currentVideoKey]) { delete aiSummaryCache[currentVideoKey]; aiConversationHistory = []; GM_setValue('aiSummaryCache', aiSummaryCache); }
            lastAdCheckResult = null; adDetectionNotified = false;
            isGeneratingAI = true;
            const myGenerationId = ++currentGenerationId;
            currentStreamText = '';
            lastSummaryReasoning = '';
            const genBtn = document.getElementById('bseas-generate-btn');
            const retryBtn = document.getElementById('bseas-retry-btn');
            if (genBtn) genBtn.disabled = true;
            if (retryBtn) retryBtn.disabled = true;
            safeSetInnerHTML(el, `<div class="bseas-ai-result bseas-markdown stretch" id="bseas-stream-body"><div class="bseas-loading"><div class="bseas-spinner"></div><div>生成中...</div></div></div>`);
            const streamEl = document.getElementById('bseas-stream-body');
            let success = false;
            try {
                await generateAISummaryStream(subtitleText, streamEl, () => myGenerationId === currentGenerationId, outputLang);
                success = true;
            } catch (err) {
                if (myGenerationId !== currentGenerationId) return;
                showToast(`✗ 失败: ${err.message}`, 'error');
                delete aiSummaryCache[currentVideoKey];
                GM_setValue('aiSummaryCache', aiSummaryCache);
            } finally {
                if (myGenerationId === currentGenerationId) {
                    isGeneratingAI = false;
                    currentStreamText = '';
                    if (currentTab === 'ai') {
                        // 记录用户在流式输出期间的浏览位置，重绘后恢复，避免回复结束自动回顶
                        const streamBody = document.getElementById('bseas-stream-body');
                        const streamScroll = streamBody ? streamBody.scrollTop : 0;
                        renderAITab(el);
                        if (success) {
                            const resultEl = document.getElementById('bseas-ai-result');
                            if (streamScroll > 4 && resultEl) {
                                // 流式正文与最终结果的首部内容一致，按同一偏移映射到新容器
                                el.scrollTop += (resultEl.getBoundingClientRect().top - el.getBoundingClientRect().top) + streamScroll;
                            } else {
                                el.scrollTop = 0;
                            }
                        }
                    }
                    if (success) {
                        showToast('✓ 解析完成', 'success');
                        updateDotState();
                    }
                }
            }
        }
        document.getElementById('bseas-generate-btn')?.addEventListener('click', doGenerate);
        document.getElementById('bseas-retry-btn')?.addEventListener('click', doGenerate);
        document.getElementById('bseas-stale-hint')?.addEventListener('click', doGenerate);
        document.getElementById('bseas-raw-toggle')?.addEventListener('change', e => {
            const oldToggle = document.getElementById('bseas-raw-toggle');
            const oldRect = oldToggle ? oldToggle.getBoundingClientRect() : null;
            showRawAIText = e.target.checked;
            renderAITab(el);
            if (oldRect) {
                const newToggle = document.getElementById('bseas-raw-toggle');
                if (newToggle) {
                    const newRect = newToggle.getBoundingClientRect();
                    el.scrollTop += (newRect.top - oldRect.top);
                }
            }
        });
        el.querySelector('.bseas-sp-skip')?.addEventListener('click', e => { e.stopPropagation(); seekToTime(parseFloat(e.currentTarget.dataset.end)); });
        el.querySelector('.bseas-sp-cancel')?.addEventListener('click', e => {
            e.stopPropagation();
            adSegments = [];
            lastAdCheckResult = { type: 'none', segments: [] };
            overwriteCachedAdAsNone(currentVideoKey);
            progressMarkInitialized = false;
            const existingMark = document.getElementById('bseas-ad-progress-mark');
            if (existingMark) existingMark.remove();
            showToast('✓ 已取消广告标记', 'success');
            renderAITab(el);
        });
        const fBtn = document.getElementById('bseas-followup-btn');
        const fInput = document.getElementById('bseas-followup-input');
        if (fBtn && fInput) {
            const send = async () => {
                const q = fInput.value.trim();
                if (!q) return;
                if (isGeneratingAI) { showToast('请等待当前生成完成', 'warning'); return; }
                isGeneratingAI = true;
                const myGenerationId = ++currentGenerationId;
                currentFollowupQ = q;
                currentFollowupText = '';
                fBtn.disabled = true; fBtn.textContent = '思考中...'; fInput.disabled = true;
                const followupSection = el.querySelector('.bseas-followup-section');
                if (!followupSection) { isGeneratingAI = false; currentFollowupQ = null; currentFollowupText = ''; fBtn.disabled = false; fBtn.textContent = '发送追问'; fInput.disabled = false; return; }
                // 每条追问的回答容器使用代次唯一 id，避免与历史回答重名而写错目标
                const answerId = `bseas-stream-followup-${myGenerationId}`;
                const qaEl = document.createElement('div');
                qaEl.className = 'bseas-qa-item';
                safeSetInnerHTML(qaEl, `<div class="bseas-qa-q">${ASK_ICON_SVG}<span>${escapeHtml(q)}</span></div><div class="bseas-qa-a bseas-markdown" id="${answerId}"><div style="display:flex;align-items:center;gap:8px;color:var(--bseas-text-muted);"><span class="bseas-spinner" style="width:16px;height:16px;border-width:2px;"></span>正在解答...</div></div>`);
                followupSection.insertAdjacentElement('beforebegin', qaEl);
                const ansEl = qaEl.querySelector('.bseas-qa-a');
                aiConversationHistory.push({ role: 'user', content: q });
                const renderer = createThrottledRenderer(ansEl, { shouldRender: () => myGenerationId === currentGenerationId });
                let followupReasoning = '';
                try {
                    const a = await callAPIStream(aiConversationHistory, (text, reasoning) => { currentFollowupText = text; followupReasoning = reasoning || ''; renderer.update(text, followupReasoning); });
                    if (myGenerationId !== currentGenerationId) return;
                    renderer.finalize(a, followupReasoning);
                    aiConversationHistory.push({ role: 'assistant', content: a });
                    appendCachedQA(currentVideoKey, q, a);
                    currentFollowupQ = null;
                    currentFollowupText = '';
                    fInput.value = '';
                    showToast('✓ 回复完成', 'success');
                } catch (e) {
                    renderer.cancel();
                    if (myGenerationId !== currentGenerationId) return;
                    safeSetInnerHTML(ansEl, `<span style="color:#ef4444;">❌ 追问失败: ${escapeHtml(e.message)}</span>`);
                    aiConversationHistory.pop();
                    showToast(`✗ 出错: ${e.message}`, 'error');
                } finally {
                    if (myGenerationId === currentGenerationId) { isGeneratingAI = false; currentFollowupQ = null; currentFollowupText = ''; fBtn.disabled = false; fBtn.textContent = '发送追问'; fInput.disabled = false; fInput.focus({ preventScroll: true }); }
                }
            };
            fBtn.addEventListener('click', e => { e.stopPropagation(); send(); });
            fInput.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); send(); } });
        }
    }

    // ===================== 22. 文本页渲染 =====================
    function renderTextTab(el) {
        if (!currentSubtitleData?.body?.length) { safeSetInnerHTML(el, '<div class="bseas-empty">暂无数据</div>'); return; }
        safeSetInnerHTML(el, `<div class="bseas-text-controls"><label class="bseas-checkbox-label"><input type="checkbox" id="bseas-ts-toggle" ${textShowTimestamps ? 'checked' : ''}>包含时间戳</label><span id="bseas-ts-hint" style="font-size:12px;color:var(--bseas-text-muted);">格式:[MM:SS.ms]</span></div><textarea class="bseas-text-area" id="bseas-text-out" readonly>${escapeHtml(getFormattedText())}</textarea><button class="bseas-btn bseas-btn-primary" id="bseas-text-copy-btn" style="flex:0 0 auto;margin-top:12px;"><svg viewBox="0 0 24 24" width="18" height="18"><path fill="currentColor" d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>复制</button>`);
        document.getElementById('bseas-ts-toggle')?.addEventListener('change', e => { textShowTimestamps = e.target.checked; GM_setValue('bseas_text_show_timestamps', textShowTimestamps); document.getElementById('bseas-text-out').value = getFormattedText(); });
        document.getElementById('bseas-text-copy-btn')?.addEventListener('click', () => { const t = getFormattedText(); if (t) { GM_setClipboard(t); showToast('✓ 已复制', 'success'); } });
    }

    // ===================== 23. 设置页渲染 =====================
    function renderSettingsTab(el) {
        const pOptions = Object.keys(API_PLATFORMS).map(k => `<option value="${k}" ${bseas_platform === k ? 'selected' : ''}>${API_PLATFORMS[k].name}</option>`).join('');
        const tabOptions = Object.keys(TAB_OPTIONS).map(k => `<option value="${k}" ${bseas_auto_open_tab === k ? 'selected' : ''}>${TAB_OPTIONS[k]}</option>`).join('');
        const detailOptions = Object.keys(DETAIL_LEVELS).map(k => `<option value="${k}" ${bseas_detail_level === k ? 'selected' : ''}>${DETAIL_LEVELS[k]}</option>`).join('');
        // 窗口大小输入框默认显示面板当前实际尺寸
        const livePanel = document.querySelector('.bseas-panel');
        const livePanelW = livePanel ? livePanel.offsetWidth : Math.min(430, document.documentElement.clientWidth - 40);
        const livePanelH = livePanel ? livePanel.offsetHeight : Math.min(document.documentElement.clientHeight - 120, Math.round(document.documentElement.clientHeight * 0.66));
        const currentPlatformKey = GM_getValue('bseas_api_key_' + bseas_platform, '');
        const updateBadgeHtml = (hasUpdate && bseas_update_mode !== 'disabled') ? ` <a href="${updateLinkUrl || SCRIPTCAT_URL}" target="_blank" rel="noopener noreferrer" class="bseas-update-badge">新版本 v${escapeHtml(latestVersion)}</a>` : '';
        safeSetInnerHTML(el, `<div class="bseas-settings">
    <div id="bseas-settings-main">
    <section class="bseas-settings-section">
        <div style="display:flex;justify-content:space-between;align-items:center;margin:0 4px 8px 4px;">
            <div class="bseas-settings-section-title" style="margin:0;">API 配置</div>
            <span id="bseas-api-hint-btn" style="font-size:12px;font-weight:500;color:var(--bseas-primary);cursor:pointer;letter-spacing:0;">查看使用提示</span>
        </div>
        <div class="bseas-collapse" id="bseas-api-hint-collapse" style="margin-bottom:10px;">
            <div class="bseas-collapse-inner">
                <div id="bseas-api-hint-box" style="background:rgba(0,174,236,0.05);border:1px solid rgba(0,174,236,0.15);border-radius:12px;padding:14px;font-size:12.5px;color:#0c4a6e;line-height:1.65;">
                    <div style="font-weight:600;margin-bottom:4px;font-size:13px;color:#0c4a6e;">前置基础</div>
                    <ul style="margin:0 0 10px 0;padding-left:18px;"><li style="margin-bottom:4px;"><b>什么是 AI API：</b>第三方 AI 大模型开放的调用接口，发送文字请求，云端 AI 服务器返回回答。本程序的 AI 分析、视频总结、广告跳过、舆情分析功能均依赖此接口。</li><li><b>什么是 API Key（密钥）：</b>相当于 AI 接口的「门禁密码」，每次调用 AI 都需要携带此密钥验证身份、扣除额度。密钥请勿泄露。本程序开源可查，不会上传您的 API Key。</li></ul>
                    <div style="font-weight:600;margin-bottom:4px;font-size:13px;color:#0c4a6e;">获取 API Key</div>
                    <ul style="margin:0 0 10px 0;padding-left:18px;"><li style="margin-bottom:4px;">选择心仪的供应商（推荐 DeepSeek），点击「获取 API Key」跳转至供应商官网，注册账号。付费模型需小额充值（归属供应商）。也可选择智谱的免费模型。</li><li>找到 API 密钥入口，创建一个 API 密钥。不要泄露此密钥！</li></ul>
                    <div style="font-weight:600;margin-bottom:4px;font-size:13px;color:#0c4a6e;">使用 API Key</div>
                    <ul style="margin:0;padding-left:18px;"><li>在本程序中选择供应商和模型，输入 API Key 即可。本程序场景不需要强大的模型能力，建议选择价格较低的模型。</li></ul>
                </div>
            </div>
        </div>
        <div class="bseas-settings-card">
            <div class="bseas-settings-row inline">
                <div class="bseas-settings-row-content">
                    <div class="bseas-settings-row-label">禁用 API（手动模式）</div>
                    <div class="bseas-settings-row-desc">开启后将不调用 AI 接口，改为提供提示词复制键。您可将提示词粘贴给外部 AI 工具进行分析。广告跳过功能将不可用。</div>
                </div>
                <div class="bseas-settings-row-action">
                    <label class="bseas-toggle">
                        <input type="checkbox" id="bseas-s-disable-api" ${bseas_disable_api ? 'checked' : ''}>
                        <span class="bseas-toggle-slider"></span>
                    </label>
                </div>
            </div>
            <div class="bseas-settings-row">
                <label class="bseas-settings-stack-label">平台 / 供应商</label>
                <select class="bseas-settings-input" id="bseas-s-platform">${pOptions}</select>
                <div style="margin-top:8px;"><a id="bseas-s-link" href="#" target="_blank" rel="noopener noreferrer" style="font-size:12px;color:var(--bseas-primary);text-decoration:none;font-weight:500;">获取 API Key →</a></div>
            </div>
            <div class="bseas-settings-row" id="bseas-url-wrapper" style="display:${bseas_platform === 'custom' ? 'block' : 'none'};">
                <label class="bseas-settings-stack-label">API URL Endpoint</label>
                <input type="text" class="bseas-settings-input" id="bseas-s-url" value="${escapeHtml(bseas_api_url)}">
            </div>
            <div class="bseas-settings-row">
                <label class="bseas-settings-stack-label">模型</label>
                <select class="bseas-settings-input" id="bseas-s-model-select"></select>
                <input type="text" class="bseas-settings-input" id="bseas-s-model-custom" style="margin-top:8px;display:none;" placeholder="输入自定义模型名..." value="${escapeHtml(bseas_model)}">
            </div>
            <div class="bseas-settings-row">
                <label class="bseas-settings-stack-label">API Key</label>
                <input type="text" class="bseas-settings-input bseas-password-mask" id="bseas-s-key" value="${escapeHtml(currentPlatformKey)}" placeholder="输入 API Key...">
                <div style="margin-top:8px;"><button type="button" id="bseas-s-verify">验证 API Key</button></div>
                <div class="bseas-settings-hint">本程序不会上传 API Key。请勿泄露您的 API Key！</div>
            </div>
        </div>
    </section>

    <section class="bseas-settings-section">
        <div class="bseas-settings-section-title">AI 分析</div>
        <div class="bseas-settings-card">
            <div class="bseas-settings-row inline">
                <div class="bseas-settings-row-content">
                    <div class="bseas-settings-row-label">自动 AI 分析</div>
                </div>
                <div class="bseas-settings-row-action">
                    <label class="bseas-toggle">
                        <input type="checkbox" id="bseas-s-auto" ${bseas_auto_summary ? 'checked' : ''}>
                        <span class="bseas-toggle-slider"></span>
                    </label>
                </div>
            </div>
            <div class="bseas-settings-row inline">
                <div class="bseas-settings-row-content">
                    <div class="bseas-settings-row-label">深度思考</div>
                    <div class="bseas-settings-row-desc">部分模型不支持开关思考，将不受影响</div>
                </div>
                <div class="bseas-settings-row-action">
                    <label class="bseas-toggle">
                        <input type="checkbox" id="bseas-s-deep-thinking" ${bseas_deep_thinking ? 'checked' : ''}>
                        <span class="bseas-toggle-slider"></span>
                    </label>
                </div>
            </div>
            <div class="bseas-settings-row inline">
                <div class="bseas-settings-row-content">
                    <div class="bseas-settings-row-label">舆论分析</div>
                    <div class="bseas-settings-row-desc">开启后 AI 将根据评论对评论区进行舆论分析</div>
                </div>
                <div class="bseas-settings-row-action">
                    <label class="bseas-toggle">
                        <input type="checkbox" id="bseas-s-opinion" ${bseas_opinion_analysis ? 'checked' : ''}>
                        <span class="bseas-toggle-slider"></span>
                    </label>
                </div>
            </div>
            <div class="bseas-settings-row inline">
                <div class="bseas-settings-row-content">
                    <div class="bseas-settings-row-label">AI 评价</div>
                    <div class="bseas-settings-row-desc">AI 将在总结后给出自己的评价，仅供参考。纯信息介绍、游戏实况、音乐等没有观点的视频默认不评价。</div>
                </div>
                <div class="bseas-settings-row-action">
                    <label class="bseas-toggle">
                        <input type="checkbox" id="bseas-s-ai-evaluation" ${bseas_ai_evaluation ? 'checked' : ''}>
                        <span class="bseas-toggle-slider"></span>
                    </label>
                </div>
            </div>
        </div>
    </section>

    <section class="bseas-settings-section">
        <div class="bseas-settings-section-title">面板</div>
        <div class="bseas-settings-card">
            <div class="bseas-settings-row inline">
                <div class="bseas-settings-row-content">
                    <div class="bseas-settings-row-label">自动打开面板</div>
                    <div class="bseas-settings-row-desc">仅在有字幕的视频中生效。</div>
                </div>
                <div class="bseas-settings-row-action">
                    <label class="bseas-toggle">
                        <input type="checkbox" id="bseas-s-auto-open" ${bseas_auto_open_panel ? 'checked' : ''}>
                        <span class="bseas-toggle-slider"></span>
                    </label>
                </div>
            </div>
        </div>
    </section>

    <div class="bseas-settings-link-entry" id="bseas-goto-advanced">
        <span class="bseas-settings-link-entry-label">查看高级选项</span>
        <span class="bseas-settings-link-entry-arrow"><svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M9 5l7 7-7 7"/></svg></span>
    </div>

    <div class="bseas-author-info"><div class="bseas-ext-links"><a href="${GITHUB_REPO_URL}" target="_blank" rel="noopener noreferrer" class="bseas-ext-link"><svg viewBox="0 0 24 24"><path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z"/></svg>GitHub</a><a href="${GREASYFORK_URL}" target="_blank" rel="noopener noreferrer" class="bseas-ext-link"><svg viewBox="0 0 1024 1024"><path d="M514.56 514.56m-486.4 0a486.4 486.4 0 1 0 972.8 0 486.4 486.4 0 1 0-972.8 0Z"/><path d="M389.376 249.856c102.0416 103.0144 103.9872 105.8816 99.1744 141.5168-3.84 37.5296-3.84 37.5296 172.3392 216.576 97.2288 98.2016 177.152 183.8592 177.152 190.6176 0 26.9312-21.1968 49.1008-45.2608 49.1008-20.224 0-62.5664-36.5568-204.0832-177.152-153.088-152.1152-181.9648-176.1792-196.4032-168.448-31.744 18.2784-57.7536 0.9728-159.7952-101.0688-76.0832-76.0832-98.2016-103.9872-93.3888-117.4528 5.7856-14.4384 19.2512-3.84 82.7904 58.7264L298.9056 418.304l21.1968-21.1968 21.1968-21.1968-75.1104-75.9808c-50.0736-51.0464-71.2192-77.9776-63.5392-82.7904 7.68-4.8128 38.5024 20.224 85.6576 66.4064L361.472 356.7104l22.1184-21.1968 21.1968-22.1184-73.1648-73.1648C268.0832 175.7184 250.7776 144.896 277.7088 144.896c3.84 0 53.9136 47.2064 111.6672 104.96z" fill="#FFFFFF"/></svg>Greasy Fork</a><a href="${SCRIPTCAT_URL}" target="_blank" rel="noopener noreferrer" class="bseas-ext-link"><svg viewBox="0 0 1024 1024" width="14" height="14"><path fill="currentColor" d="M501.333333 273.322667c-63.146667 0-69.461333 6.698667-102.144 6.698666C371.968 280.021333 290.218667 213.333333 249.386667 213.333333c-40.874667 0-88.533333 24.021333-88.533334 93.354667v80c0.085333 20.992 7.68 85.333333 37.546667 68.138667-35.285333 41.728-38.826667 90.410667-38.357333 137.514666-9.514667 2.730667-19.2 5.845333-28.629334 9.045334-29.184 9.984-60.16 22.698667-74.112 31.744a32 32 0 0 0 34.730667 53.76c6.656-4.309333 30.762667-14.933333 60.074667-24.96l9.728-3.2c1.962667 18.474667 6.869333 35.413333 14.165333 50.773333l-1.024 0.554667c-17.493333 9.216-33.706667 19.84-44.032 26.581333l-4.821333 3.157333a32 32 0 1 0 34.730666 53.76l5.589334-3.669333c10.453333-6.826667 23.850667-15.573333 38.442666-23.253333 3.413333-1.834667 6.698667-3.456 9.856-4.949334C288.554667 830.933333 421.12 853.333333 501.333333 853.333333s212.778667-22.4 286.592-91.648c3.157333 1.493333 6.4 3.114667 9.856 4.949334 14.592 7.68 27.989333 16.426667 38.442667 23.253333l5.589333 3.669333a32 32 0 0 0 34.730667-53.76l-4.821333-3.157333a555.008 555.008 0 0 0-44.032-26.581333l-1.024-0.554667c7.296-15.36 12.202667-32.298667 14.165333-50.773333l9.728 3.2c29.312 10.026667 53.418667 20.650667 60.117333 24.96a32 32 0 0 0 34.688-53.76c-13.952-9.045333-44.928-21.76-74.069333-31.744-9.429333-3.2-19.157333-6.314667-28.672-9.088 0.512-47.104-3.072-95.744-38.4-137.472 29.866667 17.194667 37.546667-47.146667 37.589333-68.181334V306.688C841.813333 237.354667 794.154667 213.333333 753.28 213.333333c-40.832 0-122.581333 66.688-149.76 66.688-32.725333 0-39.04-6.698667-102.186667-6.698666z"/></svg>脚本猫</a></div><p class="bseas-author-text">作者: <a href="https://github.com/LiuMashiro" target="_blank" class="bseas-author-link">LiuMashiro</a> · 当前版本: v${SCRIPT_VERSION}${updateBadgeHtml}</p></div>
            <div style="display:flex; align-items:center; justify-content:center; flex-wrap:wrap; gap:6px; margin-top:2px;">
                <span id="bseas-storage-usage" style="font-size:12px; color:var(--bseas-text-muted);"></span>
                <span style="color: var(--bseas-text-muted);">|</span>
                <a href="javascript:void(0);" class="bseas-danger-link" id="bseas-clear-cache">清除所有储存</a>
                <span style="color: var(--bseas-text-muted);">|</span>
                <a href="javascript:void(0);" class="bseas-danger-link" id="bseas-factory-reset">清除所有储存并恢复出厂设置</a>
            </div>
            <div style="display:flex; align-items:center; justify-content:center; gap:12px; margin-top:8px; font-size:12px;">
                <a href="https://github.com/LiuMashiro/Bilibili-Subtitle-Extraction-AI-Summary-Ad-Skipping/blob/main/LEGAL.md" target="_blank" rel="noopener noreferrer" class="bseas-disclaimer-link" id="bseas-show-disclaimer">法律说明</a>
            </div>
    </div>

    <div class="bseas-settings-page" id="bseas-settings-advanced" style="display:none;">
        <div class="bseas-settings-back" id="bseas-back-to-main">
            <svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z"/></svg>
            <span>返回</span>
        </div>
        <section class="bseas-settings-section">
            <div class="bseas-settings-section-title">AI</div>
            <div class="bseas-settings-card">
                <div class="bseas-settings-row inline">
                    <div class="bseas-settings-row-content">
                        <div class="bseas-settings-row-label">AI 总结详细程度</div>
                    </div>
                    <div class="bseas-settings-row-action">
                        <select class="bseas-settings-input" id="bseas-s-detail">${detailOptions}</select>
                    </div>
                </div>
                <div class="bseas-settings-row inline">
                    <div class="bseas-settings-row-content">
                        <div class="bseas-settings-row-label">启用二次确认</div>
                        <div class="bseas-settings-row-desc">启用后，当字数超过限制时，AI 处理前将向您二次确认，以免浪费 Tokens。</div>
                    </div>
                    <div class="bseas-settings-row-action">
                        <label class="bseas-toggle">
                            <input type="checkbox" id="bseas-s-confirm-enable" ${bseas_confirm_enabled ? 'checked' : ''}>
                            <span class="bseas-toggle-slider"></span>
                        </label>
                    </div>
                </div>
                <div class="bseas-settings-row">
                    <label class="bseas-settings-stack-label">二次确认字数阈值</label>
                    <input type="number" class="bseas-settings-input" id="bseas-s-confirm-chars" value="${bseas_confirm_chars}" min="1000" ${!bseas_confirm_enabled ? 'disabled' : ''}>
                    <div class="bseas-settings-hint">此处字数包括时间戳。</div>
                </div>
                <div class="bseas-settings-row inline">
                    <div class="bseas-settings-row-content">
                        <div class="bseas-settings-row-label">广告自动跳过</div>
                        <div class="bseas-settings-row-desc">开启后检测到广告时段将自动跳过。关闭后仅在进度条标黄提示，不自动跳转。</div>
                        <div class="bseas-settings-hint">广告跳过功能仅在 AI 分析后可用。</div>
                    </div>
                    <div class="bseas-settings-row-action">
                        <label class="bseas-toggle">
                            <input type="checkbox" id="bseas-s-auto-skip" ${bseas_auto_skip_ad ? 'checked' : ''}>
                            <span class="bseas-toggle-slider"></span>
                        </label>
                    </div>
                </div>
                <div class="bseas-settings-row">
                    <label class="bseas-settings-stack-label">获取评论数上限</label>
                    <input type="number" class="bseas-settings-input" id="bseas-s-opinion-count" value="${bseas_opinion_comments_count}" min="0" max="100">
                    <div class="bseas-settings-hint">获取的评论数可能会小于但不会超过此限制；数量太少时视为无参考价值，不进行舆论分析。</div>
                </div>
                <div class="bseas-settings-row inline">
                    <div class="bseas-settings-row-content">
                        <div class="bseas-settings-row-label">舆论图</div>
                        <div class="bseas-settings-row-desc">AI 将归纳评论区的不同立场及占比，并以饼图展示。</div>
                    </div>
                    <div class="bseas-settings-row-action">
                        <label class="bseas-toggle">
                            <input type="checkbox" id="bseas-s-opinion-chart" ${bseas_opinion_chart ? 'checked' : ''}>
                            <span class="bseas-toggle-slider"></span>
                        </label>
                    </div>
                </div>
                <div class="bseas-settings-row inline">
                    <div class="bseas-settings-row-content">
                        <div class="bseas-settings-row-label">逻辑导图</div>
                        <div class="bseas-settings-row-desc">AI 会为思想深度或逻辑深度较高的视频生成逻辑导图；AI 评价包含推理过程时，也可附带导图说明其逻辑。</div>
                    </div>
                    <div class="bseas-settings-row-action">
                        <label class="bseas-toggle">
                            <input type="checkbox" id="bseas-s-mindmap" ${bseas_mindmap ? 'checked' : ''}>
                            <span class="bseas-toggle-slider"></span>
                        </label>
                    </div>
                </div>
                <div class="bseas-settings-row inline">
                    <div class="bseas-settings-row-content">
                        <div class="bseas-settings-row-label">强制 AI 评价</div>
                        <div class="bseas-settings-row-desc">默认由 AI 自行判断视频是否值得评价。开启后不再判断，所有视频都会输出 AI 评价。</div>
                    </div>
                    <div class="bseas-settings-row-action">
                        <label class="bseas-toggle">
                            <input type="checkbox" id="bseas-s-force-eval" ${bseas_force_eval ? 'checked' : ''}>
                            <span class="bseas-toggle-slider"></span>
                        </label>
                    </div>
                </div>
            </div>
        </section>
        <section class="bseas-settings-section">
            <div class="bseas-settings-section-title">面板</div>
            <div class="bseas-settings-card">
                <div class="bseas-settings-row">
                    <label class="bseas-settings-stack-label">自动打开面板时的标签页</label>
                    <select class="bseas-settings-input" id="bseas-s-auto-tab" ${!bseas_auto_open_panel ? 'disabled' : ''}>${tabOptions}</select>
                </div>
                <div class="bseas-settings-row inline">
                    <div class="bseas-settings-row-content">
                        <div class="bseas-settings-row-label">按钮默认位置</div>
                        <div class="bseas-settings-row-desc">拖动按钮和面板以改变位置</div>
                    </div>
                    <div class="bseas-settings-row-action">
                        <select class="bseas-settings-input" id="bseas-s-pos-preset"><option value="top-left" ${bseas_panel_pos_preset === 'top-left' ? 'selected' : ''}>左上</option><option value="top-right" ${bseas_panel_pos_preset === 'top-right' ? 'selected' : ''}>右上</option><option value="bottom-left" ${bseas_panel_pos_preset === 'bottom-left' ? 'selected' : ''}>左下</option><option value="bottom-right" ${bseas_panel_pos_preset === 'bottom-right' ? 'selected' : ''}>右下</option></select>
                    </div>
                </div>
                <div class="bseas-settings-row">
                    <label class="bseas-settings-stack-label">窗口大小</label>
                    <div class="bseas-size-inputs">
                        <input type="number" class="bseas-settings-input" id="bseas-s-panel-w" value="${livePanelW}" min="340" max="550" aria-label="窗口宽度（像素）">
                        <span class="bseas-size-x">×</span>
                        <input type="number" class="bseas-settings-input" id="bseas-s-panel-h" value="${livePanelH}" min="320" max="1100" aria-label="窗口高度（像素）">
                    </div>
                    <div class="bseas-settings-hint">单位为像素，实际尺寸不会超过浏览器窗口可用范围。<span id="bseas-s-panel-size-reset" class="bseas-inline-link">恢复默认大小</span></div>
                </div>
                <div class="bseas-settings-row inline">
                    <div class="bseas-settings-row-content">
                        <div class="bseas-settings-row-label">锁定窗口大小</div>
                        <div class="bseas-settings-row-desc">锁定后无法再通过拖动面板边缘改变大小，只能在此处修改。</div>
                    </div>
                    <div class="bseas-settings-row-action">
                        <label class="bseas-toggle">
                            <input type="checkbox" id="bseas-s-lock-size" ${bseas_panel_lock_size ? 'checked' : ''}>
                            <span class="bseas-toggle-slider"></span>
                        </label>
                    </div>
                </div>
                <div class="bseas-settings-row">
                    <label class="bseas-settings-stack-label">自动更新提醒</label>
                    <select class="bseas-settings-input" id="bseas-s-update-mode">
                        <option value="always" ${bseas_update_mode === 'always' ? 'selected' : ''}>总是</option>
                        <option value="reduced" ${bseas_update_mode === 'reduced' ? 'selected' : ''}>弱化</option>
                        <option value="disabled" ${bseas_update_mode === 'disabled' ? 'selected' : ''}>禁用</option>
                    </select>
                    <div class="bseas-settings-hint">总是：检测到新版本即提醒；弱化：仅重大更新且间隔 7 天以上提醒；禁用：关闭所有更新提醒。</div>
                </div>
            </div>
        </section>
    </div>
        </div>`);
        const pSelect = document.getElementById('bseas-s-platform');
        const urlWrapper = document.getElementById('bseas-url-wrapper');
        const urlInput = document.getElementById('bseas-s-url');
        const mSelect = document.getElementById('bseas-s-model-select');
        const mCustom = document.getElementById('bseas-s-model-custom');
        const pLink = document.getElementById('bseas-s-link');
        const autoOpenCheckbox = document.getElementById('bseas-s-auto-open');
        const autoTabSelect = document.getElementById('bseas-s-auto-tab');
        let previousPlatform = bseas_platform;
        function updateUIForPlatform(isInit = false) {
            const plat = pSelect.value;
            const pData = API_PLATFORMS[plat];
            pLink.href = pData.link;
            pLink.style.display = pData.link ? 'inline-block' : 'none';
            urlWrapper.style.display = plat === 'custom' ? 'block' : 'none';
            if (!isInit || plat !== 'custom') { if (plat !== 'custom') urlInput.value = pData.url; }
            urlInput.disabled = plat !== 'custom';
            const models = pData.models;
            safeSetInnerHTML(mSelect, models.map(m => `<option value="${m}">${m}</option>`).join(''));
            if (isInit) { if (models.includes(bseas_model)) mSelect.value = bseas_model; else { mSelect.value = '自定义'; mCustom.value = bseas_model; } }
            else mSelect.selectedIndex = 0;
            updateModelCustom();
        }
        function updateModelCustom() { mCustom.style.display = mSelect.value === '自定义' ? 'block' : 'none'; }
        autoOpenCheckbox.addEventListener('change', () => {
            autoTabSelect.disabled = !autoOpenCheckbox.checked;
            if (autoTabSelect.disabled) {
                autoTabSelect.classList.add('disabled-setting');
                autoTabSelect.title = '此选项在「自动打开面板」未启用时不可用';
            } else {
                autoTabSelect.classList.remove('disabled-setting');
                autoTabSelect.title = '';
            }
        });
        if (autoTabSelect.disabled) {
            autoTabSelect.classList.add('disabled-setting');
            autoTabSelect.title = '此选项在「自动打开面板」未启用时不可用';
        }
        // API 禁用开关
        const disableApiCheckbox = document.getElementById('bseas-s-disable-api');
        const apiInputs = [
            document.getElementById('bseas-s-platform'),
            document.getElementById('bseas-s-url'),
            document.getElementById('bseas-s-model-select'),
            document.getElementById('bseas-s-model-custom'),
            document.getElementById('bseas-s-key'),
            document.getElementById('bseas-s-verify')
        ];
        function toggleApiSettings(disabled) {
            apiInputs.forEach(el => {
                if (el) {
                    el.disabled = disabled;
                    if (disabled) { el.classList.add('disabled-setting'); el.title = '此选项在「禁用 API」启用时不可用'; }
                    else { el.classList.remove('disabled-setting'); el.title = ''; }
                }
            });
            const autoSkipCheckbox = document.getElementById('bseas-s-auto-skip');
            if (autoSkipCheckbox) {
                autoSkipCheckbox.disabled = disabled;
                const autoSkipLabel = autoSkipCheckbox.closest('.bseas-toggle');
                const tipText = disabled ? '此选项在「禁用 API」启用时不可用' : '';
                if (autoSkipLabel) autoSkipLabel.title = tipText;
            }
        }
        if (disableApiCheckbox) {
            toggleApiSettings(disableApiCheckbox.checked);
            disableApiCheckbox.addEventListener('change', () => toggleApiSettings(disableApiCheckbox.checked));
        }
        // 二次确认开关
        const confirmEnableCheckbox = document.getElementById('bseas-s-confirm-enable');
        const confirmCharsInput = document.getElementById('bseas-s-confirm-chars');
        function toggleConfirmThreshold(enabled) {
            confirmCharsInput.disabled = !enabled;
            if (!enabled) { confirmCharsInput.classList.add('disabled-setting'); confirmCharsInput.title = '此选项在「启用二次确认」未启用时不可用'; }
            else { confirmCharsInput.classList.remove('disabled-setting'); confirmCharsInput.title = ''; }
        }
        if (confirmEnableCheckbox) {
            toggleConfirmThreshold(confirmEnableCheckbox.checked);
            confirmEnableCheckbox.addEventListener('change', () => toggleConfirmThreshold(confirmEnableCheckbox.checked));
        }
        const opinionCountInput = document.getElementById('bseas-s-opinion-count');
        const opinionChartCheckbox = document.getElementById('bseas-s-opinion-chart');
        const opinionChartToggle = opinionChartCheckbox ? opinionChartCheckbox.closest('.bseas-toggle') : null;
        // 舆论分析开关
        const opinionCheckbox = document.getElementById('bseas-s-opinion');
        function applyOpinionCountDisabled() {
            if (!opinionCountInput) return;
            const opinionOff = !opinionCheckbox || !opinionCheckbox.checked;
            opinionCountInput.disabled = opinionOff;
            if (opinionOff) { opinionCountInput.classList.add('disabled-setting'); opinionCountInput.title = '此选项在「舆论分析」未启用时不可用'; }
            else { opinionCountInput.classList.remove('disabled-setting'); opinionCountInput.title = ''; }
            // 舆论图依赖舆论分析，关闭舆论分析时一并禁用
            if (opinionChartCheckbox) {
                opinionChartCheckbox.disabled = opinionOff;
                if (opinionChartToggle) opinionChartToggle.title = opinionOff ? '此选项在「舆论分析」未启用时不可用' : '';
            }
        }
        applyOpinionCountDisabled();
        if (opinionCheckbox) {
            opinionCheckbox.addEventListener('change', () => { applyOpinionCountDisabled(); });
        }
        // 强制 AI 评价依赖「AI 评价」，关闭 AI 评价时一并禁用
        const aiEvalCheckbox = document.getElementById('bseas-s-ai-evaluation');
        const forceEvalCheckbox = document.getElementById('bseas-s-force-eval');
        const forceEvalToggle = forceEvalCheckbox ? forceEvalCheckbox.closest('.bseas-toggle') : null;
        function applyForceEvalDisabled() {
            if (!forceEvalCheckbox) return;
            const evalOff = !aiEvalCheckbox || !aiEvalCheckbox.checked;
            forceEvalCheckbox.disabled = evalOff;
            if (forceEvalToggle) forceEvalToggle.title = evalOff ? '此选项在「AI 评价」未启用时不可用' : '';
        }
        applyForceEvalDisabled();
        if (aiEvalCheckbox) {
            aiEvalCheckbox.addEventListener('change', () => { applyForceEvalDisabled(); });
        }
        pSelect.addEventListener('change', () => {
            const currentKeyInput = document.getElementById('bseas-s-key');
            GM_setValue('bseas_api_key_' + previousPlatform, currentKeyInput.value);
            previousPlatform = pSelect.value;
            updateUIForPlatform(false);
            currentKeyInput.value = GM_getValue('bseas_api_key_' + pSelect.value, '');
        });
        mSelect.addEventListener('change', updateModelCustom);
        // 恢复默认窗口大小：清除已保存的尺寸，并把输入框填为默认尺寸
        document.getElementById('bseas-s-panel-size-reset')?.addEventListener('click', () => {
            const wInput = document.getElementById('bseas-s-panel-w'), hInput = document.getElementById('bseas-s-panel-h');
            const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
            if (wInput) { wInput.value = Math.min(430, vw - 40); wInput.dataset.default = '1'; }
            if (hInput) hInput.value = Math.min(vh - 120, Math.round(vh * 0.66));
            showToast('已恢复默认大小，保存设置后生效', 'success');
        });
        // 再次手动修改尺寸时取消「恢复默认」标记
        ['bseas-s-panel-w', 'bseas-s-panel-h'].forEach(id => document.getElementById(id)?.addEventListener('input', () => {
            const wInput = document.getElementById('bseas-s-panel-w');
            if (wInput) delete wInput.dataset.default;
        }));
        // API Key 验证：失败自动重试一次，仍失败则显示错误
        const verifyBtn = document.getElementById('bseas-s-verify');
        if (verifyBtn) {
            const resetVerifyState = () => {
                verifyBtn.disabled = false;
                verifyBtn.classList.remove('ok', 'err');
                verifyBtn.textContent = '验证 API Key';
            };
            verifyBtn.addEventListener('click', async () => {
                if (verifyBtn.disabled) return;
                const keyInput = document.getElementById('bseas-s-key');
                const key = (keyInput?.value || '').trim();
                const plat = pSelect.value;
                const url = plat === 'custom' ? (urlInput.value || '').trim() : API_PLATFORMS[plat].url;
                const model = mSelect.value === '自定义' ? (mCustom.value || '').trim() : mSelect.value;
                if (!key || !url) {
                    verifyBtn.classList.add('err');
                    verifyBtn.textContent = '请输入 API Key';
                    return;
                }
                verifyBtn.disabled = true;
                verifyBtn.classList.remove('ok', 'err');
                verifyBtn.textContent = '验证中...';
                let ok = false;
                for (let i = 0; i < 2 && !ok; i++) {
                    try { await verifyApiKeyOnce(key, url, model); ok = true; }
                    catch (e) { if (i === 0) await new Promise(r => setTimeout(r, 600)); }
                }
                verifyBtn.disabled = false;
                verifyBtn.classList.add(ok ? 'ok' : 'err');
                verifyBtn.textContent = ok ? '验证成功' : '错误';
            });
            pSelect.addEventListener('change', resetVerifyState);
            document.getElementById('bseas-s-key')?.addEventListener('input', resetVerifyState);
            mSelect.addEventListener('change', resetVerifyState);
        }
        updateUIForPlatform(true);
        document.getElementById('bseas-api-hint-btn')?.addEventListener('click', () => {
            const collapse = document.getElementById('bseas-api-hint-collapse');
            const btn = document.getElementById('bseas-api-hint-btn');
            if (!collapse || !btn) return;
            const isOpen = collapse.classList.toggle('open');
            btn.textContent = isOpen ? '收起提示' : '查看使用提示';
        });
        document.getElementById('bseas-goto-advanced')?.addEventListener('click', () => {
            const main = document.getElementById('bseas-settings-main');
            const adv = document.getElementById('bseas-settings-advanced');
            if (!main || !adv) return;
            main.style.display = 'none';
            adv.style.display = 'block';
            adv.classList.remove('back');
            void adv.offsetWidth;
            const content = adv.closest('.bseas-tab-body');
            if (content) content.scrollTop = 0;
        });
        document.getElementById('bseas-back-to-main')?.addEventListener('click', () => {
            const main = document.getElementById('bseas-settings-main');
            const adv = document.getElementById('bseas-settings-advanced');
            if (!main || !adv) return;
            adv.style.display = 'none';
            adv.classList.add('back');
            main.style.display = 'block';
            main.classList.remove('bseas-main-anim');
            void main.offsetWidth;
            main.classList.add('bseas-main-anim');
            const content = main.closest('.bseas-tab-body');
            if (content) content.scrollTop = content.scrollHeight;
        });
        updateStorageUsageDisplay();
        document.getElementById('bseas-clear-cache')?.addEventListener('click', () => {
            if (!confirm('确认清除所有AI分析储存？这将删除您已生成的所有AI分析。此操作不可恢复！')) return;
            try {
                GM_deleteValue('aiSummaryCache');
                showToast('✓ 已清除储存，即将刷新页面...', 'success');
                setTimeout(() => location.reload(), 1200);
            } catch (e) { showToast('✗ 清除失败: ' + e.message, 'error'); }
        });
        document.getElementById('bseas-factory-reset')?.addEventListener('click', () => {
            if (!confirm('确认清除所有储存和设置并恢复出厂模式？这将删除您已生成的所有AI分析。此操作不可恢复！')) return;
            try {
                const keys = GM_listValues();
                keys.forEach(k => GM_deleteValue(k));
                showToast('✓ 已恢复出厂设置，即将刷新页面...', 'success');
                setTimeout(() => location.reload(), 1200);
            } catch (e) { showToast('✗ 重置失败: ' + e.message, 'error'); }
        });
    }

    // ===================== 24. 初始化与路由监听 =====================
    function init() {
        log('B站字幕获取、AI分析及广告跳过工具 v' + SCRIPT_VERSION + ' 已加载。作者：LiuMashiro');
        aiSummaryCache = loadCache();
        migrateLegacyVideoStorage();
        createUI();
        setTimeout(() => { fetchAllSubtitles(); initAdSkipMonitor(); }, AUTO_FETCH_DELAY_MS);
        setTimeout(() => { if (bseas_update_mode !== 'disabled') checkForUpdates(); checkStorageSize(); }, 5000);
    }
    function resetState() {
        if (autoGenerateTimer) { clearTimeout(autoGenerateTimer); autoGenerateTimer = null; }
        if (adSkipInterval) { clearInterval(adSkipInterval); adSkipInterval = null; }
        if (progressMarkObserver) { progressMarkObserver.disconnect(); progressMarkObserver = null; }
        abortCurrentRequest();
        currentGenerationId++;
        isGeneratingAI = false;
        currentStreamText = '';
        currentFollowupQ = null;
        currentFollowupText = '';
        lastSummaryReasoning = '';
        progressMarkInitialized = false;
        lastAdCheckResult = null; adDetectionNotified = false;
        if (playModeActive) stopPlayMode();
        if (followModeActive) stopFollowMode();
        currentVideoKey = null;
        currentAid = null;
        hotComments = [];
        allSubtitles = [];
        currentSubtitleData = null;
        selectedSubtitleId = null;
        aiConversationHistory = [];
        adSegments = [];
        hasJumpedAds = {};
        showRawAIText = false;
        subtitleSearchKeyword = '';
        previewRenderedCount = 0;
        expandedSearch = false;
        subtitleFetchRetries = 0;
        const existingMark = document.getElementById('bseas-ad-progress-mark');
        if (existingMark) existingMark.remove();
        updateUI();
        setTimeout(() => fetchAllSubtitles(), AUTO_FETCH_DELAY_MS);
    }
    let lastVideoKey = normalizeVideoKey(location.href);
    function handleUrlChange() {
        const nk = normalizeVideoKey(location.href);
        if (nk === lastVideoKey) return;
        lastVideoKey = nk;
        // 挂钩在页面history 调用链中同步执行，异常必须隔离，避免影响站点自身导航
        try { resetState(); } catch (e) {}
    }
    // SPA 导航经 history API 完成：挂钩 pushState/replaceState 与 popstate/hashchange，
    // 替代全文档 MutationObserver，避免为页面任何 DOM 变动触发回调
    const _historyPushState = history.pushState;
    history.pushState = function (...args) { const ret = _historyPushState.apply(this, args); handleUrlChange(); return ret; };
    const _historyReplaceState = history.replaceState;
    history.replaceState = function (...args) { const ret = _historyReplaceState.apply(this, args); handleUrlChange(); return ret; };
    window.addEventListener('popstate', handleUrlChange);
    window.addEventListener('hashchange', handleUrlChange);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = {
            compareVersions,
            versionDiffMeetsThreshold,
            shouldShowUpdateReminder,
            parseCorrectedSubtitleJSON,
            getCorrectedSubtitle,
            setCorrectedSubtitle,
            clearCorrectedSubtitle,
            buildFullPrompt,
            getAISummaryPrompt,
            extractOpinionChart,
            parseOpinionChartValues,
            normalizeOpinionValues,
            insertOpinionChartBlock,
            buildOpinionChartHtml,
            extractMindmap,
            extractMindmaps,
            parseMindmapSource,
            buildMindmapHtml,
            buildMindmapPendingHtml,
            renderAISummaryInto,
            markdownToHtml,
            MIN_OPINION_COMMENTS,
            normalizeVideoKey,
        };
    }
})();