/*
 * 创作副驾核心逻辑：
 * 1. 从用户自己的历史高表现推文提取表达 DNA（语气、长度、带图习惯）；
 * 2. 结合方法论模板与热点/对标素材组装 Prompt，并解析流式草稿输出；
 * 3. 管理小精灵主动探头频控与采纳草稿的曝光结果回流统计。
 */
(function (root) {
  'use strict';

  const TZ = () => (root.XP && root.XP.tz) || (typeof require === 'function' ? require('./tz.js') : null);
  const DAY_MS = 86400000;
  const HOUR_MS = 3600000;
  const PEEK_PROFILES = {
    normal: { cooldownMs: 45 * 60000, maxPerDay: 5, minViews: 3000, minVelocity: 1000 },
    low: { cooldownMs: 3 * HOUR_MS, maxPerDay: 1, minViews: 10000, minVelocity: 3000 },
  };
  const MAX_PERSONA_LEN = 2000;
  const MAX_IDEA_LEN = 500;
  const MAX_TOPIC_LEN = 120;
  const TOP_FORMULA_MIN_POSTS = 3;
  const TOP_FORMULA_CHANGE_COOLDOWN_MS = 6 * HOUR_MS;
  const TOP_FORMULA_TTL_MS = 24 * HOUR_MS;
  const TOP_FORMULA_VERSION = 2;

  function normalizePersona(raw) {
    return String(raw || '').replace(/\r\n?/g, '\n').trim().slice(0, MAX_PERSONA_LEN);
  }

  function normalizeIdea(raw) {
    return String(raw || '').replace(/\r\n?/g, '\n').trim().slice(0, MAX_IDEA_LEN);
  }

  function normalizeTopic(raw) {
    return String(raw || '').replace(/\r\n?/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_TOPIC_LEN);
  }

  function pickSourceText(src, lang) {
    if (!src) return '';
    const orig = String(src.text || '');
    const tr = String(src.translatedText || '').trim();
    if (!tr) return orig;
    const want = String(lang || 'zh').toLowerCase().startsWith('en') ? 'en' : 'zh';
    const dst = String(src.translatedLang || '').toLowerCase();
    if (!dst || dst.startsWith(want)) return tr;
    return orig;
  }

  const TEMPLATES = [
    {
      id: 'contrarian',
      zh: '反常识',
      en: 'Contrarian',
      iconPath: 'icons/tpl-contrarian.png',
      descZh: '先破除常见误区，再给一句可落地的反直觉判断',
      descEn: 'Challenge a common belief, then give a crisp takeaway',
      ruleZh: '开头直接推翻一个常见误区或表面结论，中间给 1–2 句实操观察或对比证据，结尾落在一个克制而有记忆点的判断，适合引发评论讨论。',
      ruleEn: 'Open by overturning a common assumption, back it with 1-2 grounded observations, and close with a sharp takeaway.',
    },
    {
      id: 'checklist',
      zh: '干货清单',
      en: 'Checklist',
      iconPath: 'icons/tpl-checklist.png',
      descZh: '结论先行 + 3 个可照做的要点，适合高收藏',
      descEn: 'Lead with the conclusion + 3 actionable points for saves',
      ruleZh: '第一行直接给结论或收益点，接着用 3 条短编号列出具体做法或避坑点（每条不超过 1 句话），适合拿高收藏和蓝V认证曝光。',
      ruleEn: 'Start with a clear payoff line, then list 3 tight actionable steps or pitfalls.',
    },
    {
      id: 'quote',
      zh: '引用短评',
      en: 'Quote Take',
      iconPath: 'icons/tpl-quote.png',
      descZh: '用 2–3 句话快速接住原帖亮点并补上一手视角',
      descEn: '2-3 punchy sentences adding your angle to the source post',
      ruleZh: '假设用户会直接引用（Quote）原帖发布，不需要复述原帖内容；用 2–3 句口语化短评补出你自己的经历、判断或延伸结论，控制在 90–140 字。',
      ruleEn: 'Write for a quote-post: skip summarizing the original, add 2-3 crisp sentences with your own experience or verdict.',
    },
    {
      id: 'story',
      zh: '实操对比',
      en: 'Before / After',
      iconPath: 'icons/tpl-story.png',
      descZh: '旧做法 vs 新做法的真实切面对比，真实有代入感',
      descEn: 'Contrast old workflow vs new workflow with concrete detail',
      ruleZh: '以第一人称切入：先点出以前怎么做容易卡住，再说明换了思路/工具后的具体变化，不要夸张吹嘘数据，保持真实克制。',
      ruleEn: 'Contrast the old friction with the improved approach in first person, keeping details concrete and grounded.',
    },
  ];

  const REPLY_TEMPLATES = [
    {
      id: 'witty',
      zh: '幽默接梗',
      en: 'Witty Riff',
      iconPath: 'icons/tpl-contrarian.png',
      descZh: '顺着对方的梗或吐槽轻快接一句，拉近距离又有记忆点',
      descEn: 'Playful, sharp one-liner riffing on what they just said',
      ruleZh: '顺着对方这条回复的情绪或关键词接一个巧梗或会心吐槽：短促轻快（15-50字为佳），像熟人闲聊接话，不要端着说教。',
      ruleEn: 'Riff naturally on the commenter\'s point or vibe with light wit and zero stiffness (keep it snappy, 1-2 lines).',
    },
    {
      id: 'warm',
      zh: '真诚致谢',
      en: 'Warm Thanks',
      iconPath: 'icons/tpl-checklist.png',
      descZh: '接到夸奖或反馈时，用真实不客套的口吻回应并顺带补充一句',
      descEn: 'Genuine appreciation paired with one concrete note or next step',
      ruleZh: '先自然回应对方提到的具体点或肯定，不写“感谢您的认可与支持”这类客服腔；加半句你真实的想法、细节或欢迎继续提意见。',
      ruleEn: 'Acknowledge the exact detail they mentioned in a warm human voice (avoid scripted customer-service phrases) plus one helpful note.',
    },
    {
      id: 'engage',
      zh: '走心互动',
      en: 'Conversational Hook',
      iconPath: 'icons/tpl-quote.png',
      descZh: '接住话题再轻量抛回一个好接的问题，把评论区聊活',
      descEn: 'Build on their take and toss back an easy question to spark replies',
      ruleZh: '先简短接住对方的话，再用一个具体、低门槛的小问题把互动接下去（比如问 ta 最常用的场景或卡点），引发二次讨论。',
      ruleEn: 'Validate or build briefly on their comment, then ask one specific, easy-to-answer follow-up question to keep the thread going.',
    },
    {
      id: 'value',
      zh: '干货补刀',
      en: 'Helpful Add-on',
      iconPath: 'icons/tpl-story.png',
      descZh: '顺手补一个实操细节、坑点或延伸技巧，让路人看了也点赞',
      descEn: 'Add one practical tip, edge case, or quick behind-the-scenes detail',
      ruleZh: '针对对方回复的内容，直接补一个立刻能用上的小细节、真实踩坑或隐藏用法：开门见山，不写空泛总结。',
      ruleEn: 'Drop one concrete tip, workaround, or behind-the-scenes detail directly relevant to their comment.',
    },
  ];

  const VOICE_NATIVE_TEMPLATE = {
    id: 'voice_native',
    zh: '跟随分身',
    en: 'Match Voice',
    iconPath: '',
    descZh: '保留该分身近期的行文结构与节奏，不强套固定模板',
    descEn: 'Keep this persona\'s natural structure and cadence without forcing a rigid template',
    ruleZh: '严格遵循上方该写作分身近期推文样本（及风格卡）的开场方式、段落节奏、信息密度与收尾习惯，不强行套用外部模板框架。',
    ruleEn: 'Follow the persona\'s natural opening, paragraph cadence, information density, and closing style from their recent posts and style card.',
  };

  function getTemplatesForMode(mode) {
    return mode === 'reply' ? REPLY_TEMPLATES : TEMPLATES;
  }

  function getTemplate(id, mode) {
    if (id === 'voice_native' && mode !== 'reply') return VOICE_NATIVE_TEMPLATE;
    const list = getTemplatesForMode(mode);
    return list.find((t) => t.id === id) || list[0];
  }

  /** 从用户自己的 acct.posts（近 90 天）提取风格样本与特征 */
  function extractDna(myPosts, now) {
    const ts = Number.isFinite(now) ? now : Date.now();
    const cutoff = ts - 90 * DAY_MS;
    const originals = (Array.isArray(myPosts) ? myPosts : [])
      .filter((p) => p && p.kind !== 'reply' && (!p.createdAt || p.createdAt >= cutoff) && String(p.text || '').trim().length >= 12)
      .slice()
      .sort((a, b) => ((Number(b.impV) || Number(b.impressions) || 0) - (Number(a.impV) || Number(a.impressions) || 0)))
      .slice(0, 5);

    if (!originals.length) {
      return { samples: [], avgLen: 120, mediaRate: 0, summaryZh: '', summaryEn: '' };
    }
    const avgLen = Math.round(originals.reduce((s, p) => s + [...String(p.text || '')].length, 0) / originals.length);
    const mediaCnt = originals.filter((p) => p.media && p.media !== 'none').length;
    const samples = originals.map((p) => ({
      text: String(p.text || '').replace(/\s+/g, ' ').trim().slice(0, 240),
      impressions: Number(p.impressions) || 0,
      impV: Number(p.impV) || 0,
    }));
    return {
      samples,
      avgLen,
      mediaRate: mediaCnt / originals.length,
      summaryZh: `参考了你近 90 天曝光最高的 ${samples.length} 条原创帖（平均约 ${avgLen} 字）`,
      summaryEn: `Grounded in your top ${samples.length} original posts from the last 90 days (~${avgLen} chars avg)`,
    };
  }

  function buildVoiceContextLines(voice, lang, isReply) {
    const handle = String((voice && voice.handle) || '').replace(/^@+/, '');
    const name = String((voice && voice.name) || handle);
    const samples = Array.isArray(voice && voice.samples) ? voice.samples : [];
    const styleCardText = voice && voice.styleCard && String(voice.styleCard.text || '').trim();
    const avgLen = Number(voice && voice.avgLen) || 140;
    const crossLang = Boolean(voice && voice.detectedLang && voice.detectedLang !== lang);

    const sampleStr = samples.length
      ? samples.map((s, i) => `[${i + 1}]\n${String(s.text || '')}`).join('\n\n')
      : (lang === 'en' ? '(No recent sample posts cached.)' : '（暂无近期推文样本）');

    if (lang === 'en') {
      const lines = [];
      if (styleCardText) {
        lines.push(`[Persona Style Card for @${handle} (${name})]`);
        lines.push(styleCardText);
        lines.push('');
      }
      lines.push(`[Persona Voice Samples from @${handle} (${name}) — ${samples.length} recent/top posts, ~${avgLen} chars avg (study this opening hook, line breaks, density, and framing)]`);
      lines.push(sampleStr);
      lines.push('');
      lines.push('[Persona Voice Guardrails]');
      lines.push(`- NEVER impersonate @${handle}, NEVER copy their sentences verbatim, and NEVER invent experiences in their name; borrow ONLY their structural rhythm, framing, and voice cadence.`);
      if (crossLang) {
        lines.push(`- Note: @${handle} writes primarily in Chinese; absorb their framing and pacing, and output crisp, idiomatic English without translationese.`);
      }
      if (isReply) {
        lines.push('- Keep the reply concise and natural for a comment thread (typically 10-45 words).');
      }
      return lines;
    }

    const lines = [];
    if (styleCardText) {
      lines.push(`【目标写作分身 @${handle}（${name}）的稳定风格卡】`);
      lines.push(styleCardText);
      lines.push('');
    }
    lines.push(`【目标写作分身 @${handle}（${name}）近期真实推文样本（共 ${samples.length} 条，平均约 ${avgLen} 字；请严格学习其开场切入、换行节奏、信息密度与表达口吻）】`);
    lines.push(sampleStr);
    lines.push('');
    lines.push('【分身借鉴边界（必须遵守）】');
    lines.push(`- 严禁以 @${handle} 本人自称，严禁照搬原句或编造对方经历；你只是借用其表达结构、断句节奏与观察视角来替当前创作者写稿。`);
    if (crossLang) {
      lines.push(`- 跨语言要求：@${handle} 的原帖以英文为主，请你吸收其叙事结构、逻辑拆解方式与节奏感，但最终必须用自然地道的中文输出，避免翻译腔或整段输出英文。`);
    }
    if (isReply) {
      lines.push('- 这是评论区回复场景，请保持精炼自然（通常 12~80 字），不要写成大段长文。');
    }
    return lines;
  }

  function buildDraftPrompt(opts) {
    const o = opts || {};
    const src = o.sourceTweet || {};
    const isReply = o.mode === 'reply' || Boolean(src.isReply);
    const dna = o.dna || { samples: [], avgLen: 120 };
    const voice = o.voice && o.voice.mode === 'benchmark' && o.voice.handle ? o.voice : null;
    const tpl = getTemplate(o.templateId, isReply ? 'reply' : 'post');
    const lang = o.lang === 'en' ? 'en' : 'zh';
    const isAnotherAngle = !!o.angleHint;
    const userIdea = normalizeIdea(o.idea != null ? o.idea : o.userIdea);
    const userTopic = normalizeTopic(o.topic);
    const customPrompt = normalizePersona(o.customPrompt != null ? o.customPrompt : o.personaPrompt);
    const sourceText = pickSourceText(src, lang);
    const isFreeWrite = !isReply && (Boolean(o.freeWrite) || !String(sourceText || '').trim());

    const samplesBlock = dna.samples && dna.samples.length
      ? dna.samples.map((s, i) => `${i + 1}. ${s.text}`).join('\n')
      : (lang === 'en' ? '(No historical samples yet — write crisp, conversational creator English.)' : '（暂无历史高曝光样本，请用真实、口语化、像一线创作者在 X 上聊天的中文表达。）');

    const srcMeta = [
      src.authorHandle ? `@${src.authorHandle}` : null,
      src.views ? `${src.views.toLocaleString('en-US')} views` : null,
      src.velocity ? `${Math.round(src.velocity).toLocaleString('en-US')}/h` : null,
    ].filter(Boolean).join(' · ');
    const replyHandles = Array.isArray(src.replyToHandles) && src.replyToHandles.length
      ? src.replyToHandles.map((h) => `@${String(h).replace(/^@+/, '')}`).join(', ')
      : '';

    const threadList = isReply && Array.isArray(src.threadContext)
      ? src.threadContext.filter((x) => x && String(pickSourceText(x, lang) || '').trim())
      : [];

    if (isReply) {
      const replyTargetZh = replyHandles ? `（对方正在回复 ${replyHandles}）` : '';
      const replyTargetEn = replyHandles ? ` (replying to ${replyHandles})` : '';
      const threadLinesEn = [];
      if (threadList.length) {
        threadLinesEn.push('[Original Post Context (the comment below is replying to this post — stay grounded in this exact topic and never invent unrelated tools, steps, or features)]');
        const perCap = threadList.length === 1 ? 650 : 320;
        threadList.forEach((item, idx) => {
          const itemText = pickSourceText(item, lang).replace(/\s+/g, ' ').trim().slice(0, perCap);
          const who = item.authorHandle ? `@${String(item.authorHandle).replace(/^@+/, '')}` : 'creator';
          const roleLbl = idx === 0 ? `Original post (${who})` : `Previous reply (${who})`;
          threadLinesEn.push(`${roleLbl}: ${itemText}`);
        });
        threadLinesEn.push('');
      }
      const threadLinesZh = [];
      if (threadList.length) {
        threadLinesZh.push('【原帖上下文（对方是在回复以下原帖，回复必须紧扣原帖具体话题与内容，禁止脱离原帖编造无关工具或步骤）】');
        const perCap = threadList.length === 1 ? 650 : 320;
        threadList.forEach((item, idx) => {
          const itemText = pickSourceText(item, lang).replace(/\s+/g, ' ').trim().slice(0, perCap);
          const who = item.authorHandle ? `@${String(item.authorHandle).replace(/^@+/, '')}` : '原作者';
          const roleLbl = idx === 0 ? `原帖（${who}）` : `上一条回复（${who}）`;
          threadLinesZh.push(`${roleLbl}：${itemText}`);
        });
        threadLinesZh.push('');
      }
      const voiceSection = voice
        ? buildVoiceContextLines(voice, lang, true)
        : [
            lang === 'en'
              ? '[Creator\'s Voice Samples (match this natural tone and cadence; keep replies punchy, typically 10-45 words)]'
              : '【创作者本人平时表达风格样本（请模仿这种真实口吻；回复以精炼自然为主，通常 12~80 字）】',
            samplesBlock,
          ];
      if (lang === 'en') {
        const baseReplyEn = [
          voice
            ? `You are an X (Twitter) creator reply copilot. Draft 3 concise, natural X replies to the comment below from 3 distinct angles, channeling the voice and framing of @${voice.handle}.`
            : 'You are an X (Twitter) creator reply copilot. Draft 3 concise, natural X replies to the comment below from 3 distinct angles, matching the creator\'s real voice.',
          '',
          ...threadLinesEn,
          `[Comment to Reply To${srcMeta ? ` (${srcMeta})` : ''}${replyTargetEn}]`,
          sourceText.slice(0, 700),
          '',
          ...voiceSection,
          '',
          `[Reply Style: ${tpl.en}]`,
          tpl.ruleEn,
          userIdea ? `[Creator's Reply Direction (Core Focus — Center All 3 Replies Around This)]\n${userIdea}\nKeep all 3 reply options focused on this direction while varying the angle or phrasing.` : '',
          isAnotherAngle ? 'IMPORTANT: Give fresh reply angles distinctly different from obvious small talk.' : '',
          '',
        ];
        if (!customPrompt) {
          return baseReplyEn.concat([
            '[Style Guardrails]',
            '- Sound like a real creator replying in the comments, NOT an AI bot or customer support.',
            '- Stay strictly grounded in the original post and comment context; never invent unrelated tools, configs, steps, or features not mentioned there.',
            '- Concise and conversational; no hashtags, no stiff formalities, no empty flattery.',
            '- Output strictly: first line starting with `WHY:` explaining in 1 short sentence why this reply angle works, followed by 3 reply candidates. Prefix each reply with `ANGLE: <2-5 words>` and put only the ready-to-send reply inside its own ```text``` fenced code block.',
          ]).filter((line) => line !== undefined).join('\n').replace(/\n{3,}/g, '\n\n');
        }
        return baseReplyEn.concat([
          '[Default Style Guidelines (overridden by User Custom Instructions below on any conflict)]',
          '- Sound like a real creator replying in the comments, NOT an AI bot or customer support.',
          '- Stay strictly grounded in the original post and comment context; never invent unrelated tools, configs, steps, or features not mentioned there.',
          '- Concise and conversational; no hashtags, no stiff formalities, no empty flattery.',
          '',
          '[User Custom Spirit Instructions — HIGHEST PRIORITY (Overrides Default Prompt & Template Preferences)]',
          'Follow the creator\'s custom instructions below with top priority. Whenever anything below conflicts with the default voice, length, punctuation, hashtags, language, or template rules above, ALWAYS follow the user\'s instructions and never weaken them with default rules:',
          customPrompt,
          '',
          '[Output Format (required for parser only; does not override user style)]',
          'First line starting with `WHY:` explaining in 1 short sentence why this reply angle works, followed by 3 reply candidates. Prefix each reply with `ANGLE: <2-5 words>` and put only the reply body inside its own ```text``` fenced code block.',
        ]).filter((line) => line !== undefined).join('\n').replace(/\n{3,}/g, '\n\n');
      }

      const baseReplyZh = [
        voice
          ? `你是 X（Twitter）创作者的评论互动副驾。请针对下面这条用户回复/评论，借鉴写作分身 @${voice.handle}（${voice.name || voice.handle}）的表达节奏与说话口吻，从 3 个明显不同的回应方向，帮创作者起草 3 条自然真诚、可直接发出的中文回复候选。`
          : '你是 X（Twitter）创作者的评论互动副驾。请针对下面这条用户回复/评论，严格贴合这位创作者自己的日常说话口吻，从 3 个明显不同的回应方向，帮 ta 起草 3 条自然真诚、可直接发出的中文回复候选。',
        '',
        ...threadLinesZh,
        `【需要回复的评论${srcMeta ? `（${srcMeta}）` : ''}${replyTargetZh}】`,
        sourceText.slice(0, 700),
        '',
        ...voiceSection,
        '',
        `【本次选用的回复风格：${tpl.zh}】`,
        tpl.ruleZh,
        userIdea ? `【创作者本次指定的回复思路方向（核心聚焦，必须围绕此方向展开）】\n${userIdea}\n请紧扣上面创作者给出的回复意图或思路，从 3 个不同表达切面起草 3 条候选，不要偏离。` : '',
        isAnotherAngle ? '特别要求：请换一组更有趣的回应角度，避免跟常规寒暄撞车。' : '',
        '',
      ];
      if (!customPrompt) {
        return baseReplyZh.concat([
          '【硬性写作边界】',
          '1. 像创作者本人在评论区接话聊天，禁止“感谢关注与认可”“非常赞同您的观点”“期待更多交流”等客服腔/AI腔。',
          '2. 紧扣原帖与评论上下文，绝对不要脑补或编造原帖里没提到的软件配置、命令行步骤或功能。',
          '3. 短小耐看，不要加 #标签，不要无故拍马屁或编造不存在的承诺。',
          '4. 严格按以下格式输出：第一行用 `WHY:` 开头用一句话说明这样回应为什么讨喜；随后输出 3 条不同切入方向的回复，每条前用一行 `ANGLE: <2-6字方向标签>` 标明方向，再紧跟一个 ```text``` 代码块（代码块内只放可直接发送的回复正文）。',
        ]).filter((line) => line !== undefined).join('\n').replace(/\n{3,}/g, '\n\n');
      }
      return baseReplyZh.concat([
        '【默认回复参考（若与下方用户设定冲突，一律以下方用户设定为准）】',
        '1. 像创作者本人在评论区接话聊天，禁止客服腔与 AI 腔。',
        '2. 紧扣原帖与评论上下文，不要脑补或编造原帖里没提到的软件配置、步骤或功能。',
        '3. 短小耐看，不要加 #标签，不要无故拍马屁或编造不存在的承诺。',
        '',
        '【用户自定义小精灵设定（最高优先级，权重高于以上所有默认提示词与模板偏好）】',
        '以下内容由创作者本人配置，必须优先且严格遵循。如果它与上方默认口吻、篇幅、断句、标点、标签、语言或模板风格存在任何冲突，一律严格按本段用户设定执行，不得用默认规则覆盖或弱化用户要求：',
        customPrompt,
        '',
        '【输出格式要求（仅用于程序解析，不影响上述内容与风格优先级）】',
        '第一行用 `WHY:` 开头用一句话说明这样回应为什么讨喜；随后输出 3 条不同切入方向的回复，每条前用一行 `ANGLE: <2-6字方向标签>` 标明方向，再紧跟一个 ```text``` 代码块（代码块内只放可直接发送的回复正文）。',
      ]).filter((line) => line !== undefined).join('\n').replace(/\n{3,}/g, '\n\n');
    }

    if (lang === 'en') {
      const introEn = voice
        ? (isFreeWrite
          ? `You are an X (Twitter) creator writing copilot. Draft 3 ready-to-post X posts from 3 distinct angles on the creator's topic below, channeling the voice, cadence, and framing of @${voice.handle} (${voice.name || voice.handle}).`
          : `You are an X (Twitter) creator writing copilot. Draft 3 ready-to-post X posts from 3 distinct angles inspired by the source post below, channeling the voice, cadence, and framing of @${voice.handle} (${voice.name || voice.handle}).`)
        : (isFreeWrite
          ? 'You are an X (Twitter) creator writing copilot. Draft 3 ready-to-post X drafts from 3 distinct angles around the creator\'s topic below, written in the creator\'s own voice.'
          : 'You are an X (Twitter) creator writing copilot. Draft 3 ready-to-post X drafts from 3 distinct angles inspired by the trending/benchmark post below, written in the creator\'s own voice.');

      const contentSectionEn = isFreeWrite
        ? [
            userTopic
              ? `[Target Topic — MANDATORY SUBJECT]\n${userTopic}\nDevelop 3 distinct angles strictly around this exact topic, without inventing fake experiences.`
              : (userIdea
                ? `[Core Topic & Direction (Primary Brief — Center All 3 Drafts Around This)]\n${userIdea}\nDevelop 3 distinct angles on this exact topic, without inventing fake experiences.`
                : '[Core Topic & Direction]\nWrite 3 sharp, original practitioner observations matching the voice samples below.'),
          ]
        : (userTopic
          ? [
              `[Target Topic — MANDATORY SUBJECT]\n${userTopic}\nAll 3 drafts MUST be written strictly about this target topic. Apply the viral formula and direction below onto this topic — NEVER copy the source post's original product, dates, revenue, or subject matter.`,
              '',
              `[Source Post${srcMeta ? ` (${srcMeta})` : ''} — Structure & Pacing Reference ONLY]`,
              sourceText.slice(0, 900),
            ]
          : [
              `[Source Post${srcMeta ? ` (${srcMeta})` : ''}]`,
              sourceText.slice(0, 900),
            ]);

      const voiceSectionEn = voice
        ? buildVoiceContextLines(voice, lang, false)
        : [
            `[Creator's Top Performing Past Posts (match this voice, rhythm, and ~${dna.avgLen || 140} char length)]`,
            samplesBlock,
          ];

      const extraIdeaEn = ((!isFreeWrite) || Boolean(userTopic)) && userIdea
        ? `[Creator's Direction for This Post (Core Focus — Center All 3 Drafts Around This)]\n${userIdea}\nKeep all 3 candidate drafts tightly focused on the creator's direction above, varying the hook or framing while staying on point.`
        : '';

      const baseParts = [
        introEn,
        '',
        ...contentSectionEn,
        '',
        ...voiceSectionEn,
        '',
        `[Template: ${tpl.en}]`,
        tpl.ruleEn,
        extraIdeaEn,
        isAnotherAngle ? 'IMPORTANT: Give fresh angles distinctly different from an obvious summary.' : '',
        '',
      ];
      if (!customPrompt) {
        return baseParts.concat([
          '[Style Guardrails]',
          '- Sound like a sharp human practitioner, NOT an AI assistant.',
          '- No hollow openings ("In today\'s fast-paced world", "Game changer"), no hashtag spam, no excessive emojis.',
          '- Output strictly: first line starting with `WHY:` explaining in 1 short sentence why this fits the creator, followed by 3 drafts from distinct angles. Prefix each draft with a short line `ANGLE: <2-5 words>` and put only the ready-to-post body inside its own ```text``` fenced code block.',
        ]).filter((line) => line !== undefined).join('\n').replace(/\n{3,}/g, '\n\n');
      }
      return baseParts.concat([
        '[Default Style Guidelines (overridden by User Custom Instructions below on any conflict)]',
        '- Sound like a sharp human practitioner, NOT an AI assistant.',
        '- No hollow openings ("In today\'s fast-paced world", "Game changer"), no hashtag spam, no excessive emojis.',
        '',
        '[User Custom Spirit Instructions — HIGHEST PRIORITY (Overrides Default Prompt & Template Preferences)]',
        'Follow the creator\'s custom instructions below with top priority. Whenever anything below conflicts with the default voice, length, punctuation, hashtags, language, or template rules above, ALWAYS follow the user\'s instructions and never weaken them with default rules:',
        customPrompt,
        '',
        '[Output Format (required for parser only; does not override user style)]',
        'First line starting with `WHY:` explaining in 1 short sentence why this fits the creator, followed by 3 drafts from distinct angles. Prefix each draft with `ANGLE: <2-5 words>` and put only the post body inside its own ```text``` fenced code block.',
      ]).filter((line) => line !== undefined).join('\n').replace(/\n{3,}/g, '\n\n');
    }

    const introZh = voice
      ? (isFreeWrite
        ? `你是 X（Twitter）创作者的写作副驾。请围绕下面创作者给出的核心主题，借鉴写作分身 @${voice.handle}（${voice.name || voice.handle}）近期的真实表达风格与结构节奏，从 3 个明显不同的切入方向，起草 3 条可直接发布到 X 的中文推文候选。`
        : `你是 X（Twitter）创作者的写作副驾。请结合下面的热点/对标素材，借鉴写作分身 @${voice.handle}（${voice.name || voice.handle}）近期的真实表达风格与结构节奏，从 3 个明显不同的切入方向，帮创作者起草 3 条可直接发布到 X 的中文短帖候选。`)
      : (isFreeWrite
        ? '你是 X（Twitter）创作者的写作副驾。请围绕下面创作者给出的核心主题，严格贴合这位创作者自己的历史爆款口吻与长度，从 3 个明显不同的切入方向，帮 ta 起草 3 条可直接发布到 X 的中文短帖候选。'
        : '你是 X（Twitter）创作者的写作副驾。请结合下面的热点/对标素材，严格贴合这位创作者自己的历史爆款口吻与长度，从 3 个明显不同的切入方向，帮 ta 起草 3 条可直接发布到 X 的中文短帖候选。');

    const contentSectionZh = isFreeWrite
      ? [
          userTopic
            ? `【核心创作主题与观点（必写核心主题，必须围绕此选题展开）】\n${userTopic}\n请紧扣上述真实选题，结合分身/风格特征从 3 个不同切面展开创作，不要跑题或编造虚假经历。`
            : (userIdea
              ? `【核心创作主题与观点（必选核心，必须围绕此主题展开）】\n${userIdea}\n请紧扣上述主题，结合分身/风格特征从 3 个不同切面展开创作，不要跑题或编造虚假经历。`
              : '【核心创作主题与观点】\n请结合下方风格样本的日常关注切面与表达习惯，起草 3 条原创实战观察。'),
        ]
      : (userTopic
        ? [
            `【创作者本次要写的真实选题（必写核心主题）】\n${userTopic}\n3 条草稿必须完全围绕这个真实选题来写；下方【参考原帖】仅作结构、钩子与节奏参考，绝对不要照搬原帖自己的主题、产品、日期或收入数字，请把【创作者思路方向】里的爆款套路迁移套用到上面的真实选题上。`,
            '',
            `【参考原帖${srcMeta ? `（${srcMeta}）` : ''}（仅借用结构公式，严禁抄主题）】`,
            sourceText.slice(0, 900),
          ]
        : [
            `【参考素材${srcMeta ? `（${srcMeta}）` : ''}】`,
            sourceText.slice(0, 900),
          ]);

    const voiceSectionZh = voice
      ? buildVoiceContextLines(voice, lang, false)
      : [
          `【创作者本人近期高曝光原创帖（请模仿这种真实说话口吻、断句节奏，篇幅尽量控制在 ${Math.max(80, Math.min(240, dna.avgLen || 140))} 字左右）】`,
          samplesBlock,
        ];

    const extraIdeaZh = ((!isFreeWrite) || Boolean(userTopic)) && userIdea
      ? `【创作者本次指定的思路方向（核心聚焦，必须围绕此方向展开）】\n${userIdea}\n请紧扣上面创作者给出的核心观点或思路方向，从 3 个不同的表达切面或结构起草 3 条候选，不要跑题。`
      : '';

    const basePartsZh = [
      introZh,
      '',
      ...contentSectionZh,
      '',
      ...voiceSectionZh,
      '',
      `【本次选用的写法模板：${tpl.zh}】`,
      tpl.ruleZh,
      extraIdeaZh,
      isAnotherAngle ? '特别要求：请换一组完全不同的切入角度重新构思，避免套路化重复。' : '',
      '',
    ];
    if (!customPrompt) {
      return basePartsZh.concat([
        '【硬性写作边界】',
        '1. 像真人一线玩家在发推交流，禁止“在这个时代”“不得不说”“干货满满”“太炸裂了”等 AI 腔和感叹号堆砌。',
        '2. 不要加一堆 #标签，不要编造创作者没做过的经历或虚假数字。',
        '3. 严格按以下格式输出：第一行用 `WHY:` 开头用一句话说明为什么这个切入点适合他；随后输出 3 条不同切入方向的草稿，每条草稿前用一行 `ANGLE: <2-6字方向标签>` 标明方向，再紧跟一个 ```text``` 代码块（代码块内只放可直接发布的正文）。',
      ]).filter((line) => line !== undefined).join('\n').replace(/\n{3,}/g, '\n\n');
    }
    return basePartsZh.concat([
      '【默认写作参考（若与下方用户设定冲突，一律以下方用户设定为准）】',
      '1. 像真人一线玩家在发推交流，禁止“在这个时代”“不得不说”“干货满满”“太炸裂了”等 AI 腔和感叹号堆砌。',
      '2. 不要加一堆 #标签，不要编造创作者没做过的经历或虚假数字。',
      '',
      '【用户自定义小精灵设定（最高优先级，权重高于以上所有默认提示词与模板偏好）】',
      '以下内容由创作者本人配置，必须优先且严格遵循。如果它与上方默认口吻、篇幅、断句、标点、标签、语言或模板风格存在任何冲突，一律严格按本段用户设定执行，不得用默认规则覆盖或弱化用户要求：',
      customPrompt,
      '',
      '【输出格式要求（仅用于程序解析，不影响上述内容与风格优先级）】',
      '第一行用 `WHY:` 开头用一句话说明为什么这个切入点适合他；随后输出 3 条不同切入方向的草稿，每条草稿前用一行 `ANGLE: <2-6字方向标签>` 标明方向，再紧跟一个 ```text``` 代码块（代码块内只放可直接发布的正文）。',
    ]).filter((line) => line !== undefined).join('\n').replace(/\n{3,}/g, '\n\n');
  }

  function extractAngleLabel(prefixText) {
    const lines = String(prefixText || '').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i].trim();
      if (!line) continue;
      const m = line.match(/^(?:[-*#>\s]*)(?:ANGLE|角度|方向)\s*[:：]\s*(.+)$/i);
      if (m) return m[1].replace(/^[*`"“「【]+|[*`"”」】]+$/g, '').trim().slice(0, 24);
      if (/^```/.test(line)) break;
    }
    return '';
  }

  /** 解析流式或完整 AI 返回，提取 WHY 理由、方向标签与草稿列表 */
  function parseDraftResponse(rawText) {
    const text = String(rawText || '').trim();
    if (!text) return { reason: '', drafts: [], angles: [] };

    let reason = '';
    const whyMatch = text.match(/^\s*WHY[:：]\s*(.+)$/m);
    if (whyMatch) reason = whyMatch[1].trim();

    const drafts = [];
    const angles = [];
    const seen = new Set();
    const pushDraft = (val, angle) => {
      const clean = String(val || '').replace(/^\s*WHY[:：].*\n?/i, '').trim();
      if (clean.length < 8 || clean.length > 2000 || seen.has(clean)) return;
      seen.add(clean);
      drafts.push(clean);
      angles.push(String(angle || '').trim());
    };

    const blockRe = /```(?:[\w-]+)?\s*([\s\S]*?)```/g;
    let lastEnd = 0;
    let m;
    while ((m = blockRe.exec(text))) {
      const prefix = text.slice(lastEnd, m.index);
      pushDraft(m[1], extractAngleLabel(prefix));
      lastEnd = blockRe.lastIndex;
    }

    // 流式输出中最后一个尚未闭合的 ```text 代码块也先预览出来（支持第 1/2/3 个方向实时流出）
    if (drafts.length < 3) {
      const rest = text.slice(lastEnd);
      const openIdx = rest.indexOf('```');
      if (openIdx >= 0) {
        const prefix = rest.slice(0, openIdx);
        const tail = rest.slice(openIdx).replace(/^```(?:[\w-]+)?\s*/, '').trim();
        if (!tail.includes('```') && tail.length >= (drafts.length ? 12 : 16)) {
          pushDraft(tail, extractAngleLabel(prefix));
        }
      }
    }

    if (!drafts.length) {
      const stripped = text.replace(/^\s*WHY[:：].*$/gm, '').trim();
      const numbered = stripped.split(/\n+(?=\s*(?:\d+[.)]|[-*])\s+)/)
        .map((s) => s.replace(/^\s*(?:\d+[.)]|[-*])\s+/, '').trim())
        .filter((s) => s.length >= 12);
      if (numbered.length >= 2) numbered.forEach((s) => pushDraft(s, ''));
      else if (stripped.length >= 12) pushDraft(stripped, '');
    }

    return { reason, drafts: drafts.slice(0, 3), angles: angles.slice(0, 3) };
  }

  function todayKey(now, tz) {
    const ts = Number.isFinite(now) ? now : Date.now();
    const T = TZ();
    if (tz && T && typeof T.dayKey === 'function') return T.dayKey(ts, tz);
    const d = new Date(ts);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function resolveOptTz(o) {
    if (o && o.tz) return o.tz;
    const T = TZ();
    if (T && o && o.settings && typeof T.resolveTimezone === 'function') {
      return T.resolveTimezone(o.settings.timezone, { lang: o.settings.lang });
    }
    return null;
  }

  function ensureCopilotState(acct) {
    if (!acct.copilot || typeof acct.copilot !== 'object') {
      acct.copilot = { peekDay: '', peekCount: 0, lastPeekAt: 0, mutedUntil: 0, seenIds: [], adopted: [] };
    }
    const c = acct.copilot;
    if (!Array.isArray(c.seenIds)) c.seenIds = [];
    if (!Array.isArray(c.adopted)) c.adopted = [];
    return c;
  }

  function calcSnoozeUntil(kind, now, tz) {
    const ts = Number.isFinite(now) ? now : Date.now();
    if (kind === '2h') return ts + 2 * HOUR_MS;
    const T = TZ();
    const nextMidnight = tz && T && typeof T.nextMidnightMs === 'function'
      ? T.nextMidnightMs(ts, tz)
      : (() => {
        const d = new Date(ts);
        return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, 0).getTime();
      })();
    return Math.max(nextMidnight, ts + 4 * HOUR_MS);
  }

  /** 判断是否触发克制型“探头递稿”，命中则返回推荐的热点帖 */
  function shouldAutoPeek(opts) {
    const o = opts || {};
    const acct = o.acct;
    const settings = o.settings || {};
    const now = Number.isFinite(o.now) ? o.now : Date.now();
    if (!acct || settings.copilotAutoPeek === false) return null;

    const freq = settings.copilotPeekFreq === 'low' ? 'low' : 'normal';
    const prof = PEEK_PROFILES[freq];

    const cp = ensureCopilotState(acct);
    if (cp.mutedUntil && now < cp.mutedUntil) return null;
    if (cp.lastPeekAt && now - cp.lastPeekAt < prof.cooldownMs) return null;

    const day = todayKey(now, resolveOptTz(o));
    const todayCount = cp.peekDay === day ? (cp.peekCount || 0) : 0;
    if (todayCount >= prof.maxPerDay) return null;

    const radarItems = (o.radar && Array.isArray(o.radar.items)) ? o.radar.items : [];
    const seen = new Set(cp.seenIds);
    const candidates = radarItems
      .filter((t) => t && t.id && !seen.has(t.id) && (t.views || 0) >= prof.minViews && (t.velocity || 0) >= prof.minVelocity)
      .slice()
      .sort((a, b) => (b.isHighMatch ? 1 : 0) - (a.isHighMatch ? 1 : 0) || (b.velocity || 0) - (a.velocity || 0));

    return candidates[0] || null;
  }

  function markPeekShown(acct, tweetId, now, tz) {
    const ts = Number.isFinite(now) ? now : Date.now();
    const cp = ensureCopilotState(acct);
    const day = todayKey(ts, tz);
    cp.peekCount = cp.peekDay === day ? (cp.peekCount || 0) + 1 : 1;
    cp.peekDay = day;
    cp.lastPeekAt = ts;
    if (tweetId && !cp.seenIds.includes(tweetId)) {
      cp.seenIds.push(tweetId);
      if (cp.seenIds.length > 100) cp.seenIds = cp.seenIds.slice(-100);
    }
    return cp;
  }

  function buildStyleCardPrompt(bm, samplePack, lang) {
    const isEn = lang === 'en';
    const handle = String((bm && bm.handle) || (samplePack && samplePack.handle) || '').replace(/^@+/, '');
    const name = String((bm && bm.name) || (samplePack && samplePack.name) || handle);
    const samples = Array.isArray(samplePack && samplePack.samples) ? samplePack.samples : [];
    const sampleStr = samples.map((s, i) => `[${i + 1}]\n${String(s.text || '')}`).join('\n\n');
    if (isEn) {
      return [
        `Analyze the writing style of X creator @${handle} (${name}) from their real posts below and distill an actionable 3-line Style Card for drafting posts in their voice.`,
        '',
        '[Recent Posts]',
        sampleStr,
        '',
        '[Output Format]',
        'Output ONLY 3 concise lines (no markdown fences, no title, no extra commentary), total 120-320 characters:',
        'Opening: <how they hook readers in line 1>',
        'Pacing: <paragraph structure, line breaks, and info density>',
        'Tone: <voice attitude, typical vocabulary, and punctuation habits>',
      ].join('\n');
    }
    return [
      `请基于下面 X 创作者 @${handle}（${name}）的真实推文样本，提炼一张可直接用于指导 AI 模仿写作的「3 行风格卡」。`,
      '',
      '【近期真实推文样本】',
      sampleStr,
      '',
      '【输出格式要求】',
      '只输出 3 行精炼要点（不要加代码块、不要标题和客套开场），总字数控制在 90–220 字：',
      '开场：<首句通常如何破题或抓注意力>',
      '节奏：<段落拆分、空行呼吸感、编号清单或信息密度特征>',
      '语气：<人设视角、常用表达习惯与标点克制程度>',
    ].join('\n');
  }

  function parseStyleCardResponse(rawText) {
    let text = String(rawText || '').trim();
    if (!text) return '';
    const fenced = text.match(/```(?:[\w-]+)?\s*([\s\S]*?)```/);
    if (fenced && fenced[1]) text = fenced[1].trim();
    const lines = text
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((l) => l.replace(/^\s*[-*•\d.)]+\s*/, '').trim())
      .filter(Boolean);
    const startIdx = lines.findIndex((l) => /^(?:开场|节奏|语气|Opening|Pacing|Tone)\s*[:：]/i.test(l));
    const picked = (startIdx >= 0 ? lines.slice(startIdx) : lines).slice(0, 6);
    return picked.join('\n').trim().slice(0, 800);
  }

  /** 组装单条推文的 AI 爆款拆解 Prompt（输出 HOOK / WHY / FORMULA / REUSE 四段结构） */
  function buildBreakdownPrompt(opts) {
    const o = opts || {};
    const src = o.sourceTweet || {};
    const ins = o.insight || {};
    const isEn = String(o.lang || 'zh').toLowerCase().startsWith('en');
    const author = String(src.authorHandle || '').replace(/^@+/, '').trim();
    const authorLabel = author ? `@${author}` : (isEn ? 'Author' : '作者');
    const body = pickSourceText(src, isEn ? 'en' : 'zh').trim().slice(0, 1400);

    const views = Number.isFinite(Number(ins.views)) ? Number(ins.views) : (Number(src.views) || 0);
    const likes = Number.isFinite(Number(ins.likes)) ? Number(ins.likes) : (Number(src.likes) || 0);
    const retweets = Number.isFinite(Number(ins.retweets)) ? Number(ins.retweets) : (Number(src.retweets) || 0);
    const replies = Number.isFinite(Number(ins.replies)) ? Number(ins.replies) : (Number(src.replies) || 0);
    const bookmarks = Number.isFinite(Number(ins.bookmarks)) ? Number(ins.bookmarks) : (Number(src.bookmarks) || 0);
    const velLabel = ins.velocityLabel || '-';
    const scoreStr = ins.score != null ? `${ins.score}/100` : '-';
    const engPct = Number.isFinite(Number(ins.engRate)) ? `${(ins.engRate * 100).toFixed(1)}%` : '-';

    if (isEn) {
      return [
        'Dissect why this X post performs the way it does, strictly for an X creator who wants actionable takeaways.',
        '',
        `[Author] ${authorLabel}`,
        `[Live Metrics] Views: ${views} | Velocity: ${velLabel} | Viral Score: ${scoreStr} | Engagement: ${engPct} | Likes: ${likes} | Reposts: ${retweets} | Replies: ${replies} | Bookmarks: ${bookmarks}${ins.attribution ? ` | Signal: ${ins.attribution}` : ''}`,
        `[Post Text]\n${body || '(No text extracted)'}`,
        '',
        '[Output Format]',
        'Output ONLY these 4 tagged blocks in English (no markdown fences, no intro/outro, crisp 1-2 sentences each):',
        '[HOOK] How the opening line stops the scroll.',
        '[WHY] Core psychological trigger, value gap, or sharing motive behind its spread.',
        '[FORMULA] Repeatable post structure and pacing pattern.',
        '[REUSE] A crisp 1-2 sentence reusable angle explaining how another creator can apply this formula to their own topic (do NOT write a fabricated example tweet).',
      ].join('\n');
    }

    return [
      '请从 X 创作者视角拆解下面这条推文的传播结构，提炼直接可落地的爆款经验（不要客套和空话）。',
      '',
      `【作者】${authorLabel}`,
      `【实时数据】曝光 ${views} | 流速 ${velLabel} | 爆款势能 ${scoreStr} | 互动率 ${engPct} | 点赞 ${likes} | 转发 ${retweets} | 回复 ${replies} | 收藏 ${bookmarks}${ins.attribution ? ` | 数据特征：${ins.attribution}` : ''}`,
      `【推文正文】\n${body || '（暂无正文）'}`,
      '',
      '【输出格式要求】',
      '严格只输出以下 4 个带标签的段落，每段 1-2 句，精炼直给，不要代码块和多余开场白：',
      '[HOOK] 开头第一句是怎么在信息流里截停注意力的',
      '[WHY] 为什么能跑出当前数据（核心情绪、信息差或转发/收藏动因）',
      '[FORMULA] 可复用的行文结构与节奏公式',
      '[REUSE] 给创作者的复用切入方向（1-2句，说明换成自己领域或产品时怎么套用这套结构，不要替作者编造虚假案例或成品推文）',
    ].join('\n');
  }

  /** 解析爆款拆解返回文本为 { hook, why, formula, reuse, raw } */
  function parseBreakdownResponse(rawText) {
    let text = String(rawText || '').trim();
    if (!text) return { hook: '', why: '', formula: '', reuse: '', raw: '' };
    const fenced = text.match(/```(?:[\w-]+)?\s*([\s\S]*?)```/);
    if (fenced && fenced[1]) text = fenced[1].trim();
    text = text.replace(/\r\n?/g, '\n').trim();

    const sections = { hook: '', why: '', formula: '', reuse: '' };
    const tagRe = /(?:^|\n)\s*(?:\*\*|__)?\s*(?:\[(HOOK|WHY|FORMULA|REUSE)\]|(开头钩子|钩子|为什么能爆|爆点归因|爆款原因|结构公式|节奏公式|可复用切入|写稿思路|复用思路|Opening\s*Hook|Hook|Why\s*It\s*Works|Formula|Reusable\s*Angle))\s*(?:\*\*|__)?\s*[:：]?\s*/gi;

    const matches = [];
    let m;
    while ((m = tagRe.exec(text)) !== null) {
      const rawTag = String(m[1] || m[2] || '').toUpperCase();
      let key = '';
      if (rawTag === 'HOOK' || /钩子|HOOK/.test(rawTag)) key = 'hook';
      else if (rawTag === 'WHY' || /为什么|爆点|爆款原因|WHY/.test(rawTag)) key = 'why';
      else if (rawTag === 'FORMULA' || /结构|节奏|FORMULA/.test(rawTag)) key = 'formula';
      else if (rawTag === 'REUSE' || /复用|写稿|REUSABLE/.test(rawTag)) key = 'reuse';
      if (key) {
        matches.push({ key, start: m.index, contentStart: m.index + m[0].length });
      }
    }

    for (let i = 0; i < matches.length; i++) {
      const cur = matches[i];
      const next = matches[i + 1];
      const val = text
        .slice(cur.contentStart, next ? next.start : text.length)
        .replace(/^\s*[:：\-]+\s*/, '')
        .trim();
      if (val && !sections[cur.key]) sections[cur.key] = val;
    }

    if (!sections.hook && !sections.why && !sections.formula && !sections.reuse) {
      sections.why = text;
    }
    return {
      hook: sections.hook,
      why: sections.why,
      formula: sections.formula,
      reuse: sections.reuse,
      raw: text,
    };
  }

  /** 将 AI 爆款拆解结果组装为可直接填入「创作思路方向」的多维写稿配方 */
  function buildBreakdownIdeaSeed(bd, lang) {
    if (!bd || typeof bd !== 'object') return '';
    const isEn = String(lang || 'zh').toLowerCase().startsWith('en');
    const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    const formula = clean(bd.formula);
    const hook = clean(bd.hook);
    const why = clean(bd.why);
    const reuse = clean(bd.reuse);

    const lines = isEn
      ? [
          formula ? `- Formula: ${formula}` : '',
          hook ? `- Hook: ${hook}` : '',
          why ? `- Why it works: ${why}` : '',
          reuse ? `- Angle: ${reuse}` : '',
        ].filter(Boolean)
      : [
          formula ? `- 结构公式：${formula}` : '',
          hook ? `- 开头钩子：${hook}` : '',
          why ? `- 爆点归因：${why}` : '',
          reuse ? `- 切入建议：${reuse}` : '',
        ].filter(Boolean);

    if (!lines.length) return normalizeIdea(bd.raw || '');
    const header = isEn ? 'Follow this viral formula:' : '按这条爆款套路来写：';
    return normalizeIdea([header, ...lines].join('\n'));
  }

  function buildDraftCacheKey(opts) {
    const o = opts || {};
    const mode = o.mode === 'reply' ? 'reply' : 'post';
    const vh = String(o.voiceHandle || '').replace(/^@+/, '').trim().toLowerCase();
    const tpl = String(o.templateId || '').trim().toLowerCase();
    const idea = normalizeIdea(o.idea);
    const topic = normalizeTopic(o.topic);
    return topic ? `${mode}|${vh}|${tpl}|${idea}|t:${topic}` : `${mode}|${vh}|${tpl}|${idea}`;
  }

  function recordAdoptedDraft(acct, meta, now) {
    const ts = Number.isFinite(now) ? now : Date.now();
    const cp = ensureCopilotState(acct);
    const snippet = String(meta && meta.text || '').replace(/\s+/g, ' ').trim().slice(0, 36);
    if (!snippet) return null;
    const voiceHandle = String((meta && meta.voiceHandle) || '').replace(/^@+/, '').trim();
    const entry = {
      at: ts,
      templateId: String((meta && meta.templateId) || 'contrarian'),
      sourceType: String((meta && meta.sourceType) || 'radar'),
      sourceHandle: String((meta && meta.sourceHandle) || ''),
      sourceId: String((meta && meta.sourceId) || ''),
      voiceMode: voiceHandle ? 'benchmark' : 'self',
      voiceHandle,
      snippet,
      matchedPostId: null,
      impressions: null,
      impV: null,
    };
    cp.adopted.unshift(entry);
    if (cp.adopted.length > 50) cp.adopted = cp.adopted.slice(0, 50);
    return entry;
  }

  /** 汇总每个对标分身的发文战绩（使用篇数、已回流数、平均曝光与相对本人均值的提升幅度） */
  function summarizeVoicePerformance(acct) {
    const posts = Array.isArray(acct && acct.posts) ? acct.posts : [];
    const ownPosts = posts.filter((p) => p && p.kind !== 'reply' && Number(p.impressions) > 0);
    const baselineAvg = ownPosts.length
      ? ownPosts.reduce((sum, p) => sum + (Number(p.impressions) || 0), 0) / ownPosts.length
      : 0;

    const adopted = acct && acct.copilot && Array.isArray(acct.copilot.adopted)
      ? acct.copilot.adopted
      : [];
    const map = {};
    for (const item of adopted) {
      if (!item || !item.voiceHandle) continue;
      const h = String(item.voiceHandle).replace(/^@+/, '').trim();
      const key = h.toLowerCase();
      if (!key) continue;
      if (!map[key]) {
        map[key] = { handle: h, count: 0, matchedCount: 0, totalImpressions: 0, avgImpressions: 0, liftPct: null };
      }
      const rec = map[key];
      rec.count++;
      if (item.matchedPostId || (item.impressions != null && Number.isFinite(Number(item.impressions)))) {
        rec.matchedCount++;
        rec.totalImpressions += Math.max(0, Number(item.impressions) || 0);
      }
    }
    for (const key of Object.keys(map)) {
      const rec = map[key];
      rec.avgImpressions = rec.matchedCount > 0 ? Math.round(rec.totalImpressions / rec.matchedCount) : 0;
      rec.liftPct = baselineAvg > 0 && rec.matchedCount > 0 && rec.avgImpressions > 0
        ? Math.round(((rec.avgImpressions - baselineAvg) / baselineAvg) * 100)
        : null;
      delete rec.totalImpressions;
    }
    return map;
  }

  /** 将塞进发帖框并实际发出后的草稿与 contentPageQuery 同步到的真实曝光做回流关联 */
  function reconcileAdopted(acct) {
    const cp = ensureCopilotState(acct);
    const posts = Array.isArray(acct.posts) ? acct.posts : [];
    if (!cp.adopted.length || !posts.length) return 0;
    let matched = 0;
    for (const item of cp.adopted) {
      if (!item || !item.snippet) continue;
      const head = item.snippet.slice(0, 14);
      const hit = posts.find((p) =>
        p && p.kind !== 'reply' &&
        (!item.at || !p.createdAt || p.createdAt >= item.at - 3600000) &&
        String(p.text || '').replace(/\s+/g, ' ').includes(head)
      );
      if (hit) {
        item.matchedPostId = hit.id;
        item.impressions = Number(hit.impressions) || 0;
        item.impV = Number(hit.impV) || 0;
        matched++;
      }
    }
    return matched;
  }

  function parseStatusHref(href) {
    const m = String(href || '').trim().match(/^(?:https?:\/\/(?:x|twitter)\.com)?\/([A-Za-z0-9_]{1,30})\/status\/(\d+)/i);
    if (!m) return null;
    return { authorHandle: m[1], id: m[2], url: `https://x.com/${m[1]}/status/${m[2]}` };
  }

  function isInsideQuotedCard(el, stopAt) {
    let cur = el && el.parentElement;
    while (cur && cur !== stopAt) {
      const tag = String(cur.tagName || '').toUpperCase();
      if (tag === 'BODY' || tag === 'HTML' || tag === 'MAIN' || tag === 'SECTION') break;
      const role = cur.getAttribute && cur.getAttribute('role');
      if (role === 'link' && tag !== 'A') return true;
      if (tag === 'ARTICLE' && cur !== stopAt) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  function isHeaderActionButton(btn, userCol) {
    if (!btn) return false;
    if (btn.hasAttribute && btn.hasAttribute('data-xguru-write-btn')) return false;
    if (userCol && userCol.contains && userCol.contains(btn)) return false;
    const tag = String(btn.tagName || '').toUpperCase();
    const role = btn.getAttribute && btn.getAttribute('role');
    if (tag !== 'BUTTON' && role !== 'button') return false;
    if (btn.getAttribute && btn.getAttribute('data-testid') === 'caret') return true;
    if (btn.getAttribute && btn.getAttribute('aria-haspopup') === 'menu') return true;
    const label = (btn.getAttribute && btn.getAttribute('aria-label')) || '';
    if (/more|更多|grok|explain|解释/i.test(label)) return true;
    if (btn.querySelector && btn.querySelector('svg')) return true;
    return false;
  }

  function findRightColInRow(row, userCol) {
    const kids = [...(row.children || [])];
    for (const sib of kids) {
      if (sib === userCol) continue;
      if (isHeaderActionButton(sib, userCol)) return sib;
      const btns = sib.querySelectorAll ? sib.querySelectorAll('button, [role="button"]') : [];
      for (const b of btns) {
        if (isHeaderActionButton(b, userCol)) return sib;
      }
    }
    return null;
  }

  function isRowTooTallOrBody(row) {
    if (!row) return true;
    if (row.querySelector && row.querySelector('[role="group"], [data-testid="tweetText"]')) return true;
    if (typeof row.getBoundingClientRect === 'function') {
      const rect = row.getBoundingClientRect();
      if (rect && Number.isFinite(rect.height) && rect.height > 72) return true;
    }
    return false;
  }

  function resolveTweetContainer(card, row) {
    if (card) return card;
    let cur = row && row.parentElement;
    for (let depth = 0; depth < 5 && cur; depth++) {
      const tag = String(cur.tagName || '').toUpperCase();
      if (tag === 'MAIN' || tag === 'SECTION' || tag === 'BODY') break;
      if (cur.querySelector && cur.querySelector('[role="group"]')) return cur;
      cur = cur.parentElement;
    }
    return (row && row.parentElement) || row;
  }

  function isHorizFlexEl(el, getStyleFn) {
    if (!el) return false;
    const tag = String(el.tagName || '').toUpperCase();
    if (tag === 'BUTTON' || tag === 'A') return false;
    if (typeof getStyleFn === 'function') {
      try {
        const st = getStyleFn(el);
        const disp = String((st && st.display) || '');
        const dir = String((st && st.flexDirection) || '');
        return disp.includes('flex') && dir !== 'column' && dir !== 'column-reverse';
      } catch (e) {
        return false;
      }
    }
    return Boolean(el.children && el.children.length > 0);
  }

  function findInnerRightFlexRow(rightCol, userCol, getStyleFn) {
    if (!rightCol) return null;
    if (isHorizFlexEl(rightCol, getStyleFn)) return rightCol;
    let cur = rightCol;
    for (let depth = 0; depth < 4 && cur; depth++) {
      const kids = [...(cur.children || [])];
      const next = kids.find((k) => {
        const kTag = String((k && k.tagName) || '').toUpperCase();
        if (kTag === 'BUTTON' || kTag === 'A') return false;
        if (isHeaderActionButton(k, userCol)) return false;
        const btns = k.querySelectorAll ? k.querySelectorAll('button, [role="button"]') : [];
        for (const b of btns) {
          if (isHeaderActionButton(b, userCol)) return true;
        }
        return false;
      });
      if (!next) break;
      if (isHorizFlexEl(next, getStyleFn)) return next;
      cur = next;
    }
    return null;
  }

  const REPLY_INDICATOR_RE = /^(?:回复|Replying\s+to)\s*@[A-Za-z0-9_]+/i;

  function detectReplyContext(tweetContainer, headerRow, linkInfo, opts) {
    const handles = [];
    const seen = new Set();
    const pushHandle = (h) => {
      const clean = String(h || '').replace(/^@+/, '').trim();
      const key = clean.toLowerCase();
      if (clean && !seen.has(key)) {
        seen.add(key);
        handles.push(clean);
      }
    };
    let isReply = false;
    if (tweetContainer && tweetContainer.querySelectorAll) {
      for (const el of tweetContainer.querySelectorAll('div, span, p')) {
        if (headerRow && headerRow.contains && headerRow.contains(el)) continue;
        if (isInsideQuotedCard(el, tweetContainer)) continue;
        if (el.closest && (el.closest('[data-testid="tweetText"]') || el.closest('[role="group"]') || el.closest('[data-xguru-write-btn]'))) continue;
        if (el.querySelector && el.querySelector('[data-testid="tweetText"], [data-testid="card.wrapper"], time, [role="group"]')) continue;
        const txt = String(el.textContent || '').replace(/\s+/g, ' ').trim();
        if (!txt || txt.length > 160) continue;
        if (!REPLY_INDICATOR_RE.test(txt)) continue;
        isReply = true;
        const matches = txt.match(/@([A-Za-z0-9_]+)/g) || [];
        for (const m of matches) pushHandle(m);
      }
    }
    const o = opts || {};
    if (o.detailReply) {
      isReply = true;
      if (!handles.length && o.detailAuthor) pushHandle(o.detailAuthor);
    }
    return { isReply, replyToHandles: handles };
  }

  function buildTargetEntry(row, userCol, rightCol, card, linkInfo, timeEl, getStyleFn) {
    const innerFlex = findInnerRightFlexRow(rightCol, userCol, getStyleFn);
    const insertMode = innerFlex ? 'prependRight' : 'afterUser';
    const tweetContainer = resolveTweetContainer(card, row);
    const replyCtx = detectReplyContext(tweetContainer, row, linkInfo);
    return {
      headerRow: row,
      userCol,
      rightCol,
      insertParent: innerFlex || row,
      insertBefore: innerFlex ? (innerFlex.firstChild || null) : (rightCol || userCol.nextSibling || null),
      insertMode,
      tweetContainer,
      linkInfo,
      timeEl,
      isReply: replyCtx.isReply,
      replyToHandles: replyCtx.replyToHandles,
    };
  }

  function findFeedTweetTargets(rootDoc, getStyleFn, opts) {
    if (!rootDoc || !rootDoc.querySelectorAll) return [];
    const scope = (rootDoc.querySelector && rootDoc.querySelector('main')) || rootDoc.body || rootDoc;
    const targets = [];
    const seenHeaders = new Set();
    const seenCards = new Set();

    const timeEls = scope.querySelectorAll('a[href*="/status/"] time');
    for (const timeEl of timeEls) {
      const timeLink = timeEl.closest ? timeEl.closest('a[href*="/status/"]') : null;
      if (!timeLink) continue;
      const linkInfo = parseStatusHref(timeLink.getAttribute && timeLink.getAttribute('href'));
      if (!linkInfo) continue;
      const card = timeLink.closest ? timeLink.closest('article, [role="article"], [data-testid="cellInnerDiv"]') : null;
      if (isInsideQuotedCard(timeLink, card)) continue;

      let cur = timeLink;
      for (let depth = 0; depth < 10 && cur; depth++) {
        const row = cur.parentElement;
        if (!row || row === card) break;
        const rTag = String(row.tagName || '').toUpperCase();
        if (rTag === 'MAIN' || rTag === 'SECTION' || rTag === 'BODY') break;
        if (seenHeaders.has(row) || (card && seenCards.has(card))) break;
        if (!isRowTooTallOrBody(row)) {
          const rightCol = findRightColInRow(row, cur);
          if (rightCol) {
            seenHeaders.add(row);
            if (card) seenCards.add(card);
            targets.push(buildTargetEntry(row, cur, rightCol, card, linkInfo, timeEl, getStyleFn));
            break;
          }
        }
        cur = row;
      }
    }

    const detailMatch = String((opts && opts.pathname) || '').match(/^\/([A-Za-z0-9_]+)\/status\/(\d+)/i);
    const isCardSeen = (c) => {
      if (seenCards.has(c)) return true;
      for (const sc of seenCards) {
        if ((sc.contains && sc.contains(c)) || (c.contains && c.contains(sc))) return true;
      }
      return false;
    };

    // 二次扫描：推文详情页主帖（<time> 在正文底部，不在顶栏，或 XDS 卡片内头像/昵称分层）
    const cards = scope.querySelectorAll('article, [role="article"], [data-testid="cellInnerDiv"]');
    for (const card of cards) {
      if (isCardSeen(card)) continue;
      if (card.querySelector && card.querySelector('[data-testid="tweetButtonInline"]')) continue;
      let mainLink = null;
      let mainTime = null;
      let linkInfo = null;
      for (const tEl of card.querySelectorAll('a[href*="/status/"] time')) {
        const a = tEl.closest ? tEl.closest('a[href*="/status/"]') : null;
        if (!a || isInsideQuotedCard(a, card)) continue;
        const parsed = parseStatusHref(a.getAttribute && a.getAttribute('href'));
        if (parsed) {
          mainLink = a;
          mainTime = tEl;
          linkInfo = parsed;
          break;
        }
      }
      if (!linkInfo && detailMatch && !targets.some((t) => t.linkInfo && t.linkInfo.id === detailMatch[2])) {
        const dHandle = detailMatch[1];
        const dLow = dHandle.toLowerCase();
        const hasAuthorHref = [...card.querySelectorAll('a[href]')].some((a) => {
          if (isInsideQuotedCard(a, card)) return false;
          const h = String((a.getAttribute && a.getAttribute('href')) || '').trim().toLowerCase();
          return h === `/${dLow}` || h === `https://x.com/${dLow}` || h === `https://twitter.com/${dLow}`;
        });
        const nonQuotedTime = [...card.querySelectorAll('time')].find((tEl) => !isInsideQuotedCard(tEl, card));
        if (hasAuthorHref && nonQuotedTime) {
          mainTime = nonQuotedTime;
          linkInfo = { authorHandle: dHandle, id: detailMatch[2], url: `https://x.com/${dHandle}/status/${detailMatch[2]}` };
        }
      }
      if (!linkInfo) continue;
      const handleLow = linkInfo.authorHandle.toLowerCase();
      const authorLinks = [];
      for (const a of card.querySelectorAll('a[href]')) {
        if (isInsideQuotedCard(a, card)) continue;
        const h = String((a.getAttribute && a.getAttribute('href')) || '').trim().toLowerCase();
        if (h === `/${handleLow}` || h === `https://x.com/${handleLow}` || h === `https://twitter.com/${handleLow}`) {
          authorLinks.push(a);
        }
      }
      if (!authorLinks.length) continue;
      authorLinks.sort((a, b) => {
        const aInUser = a.closest && a.closest('[data-testid="User-Name"]') ? 2 : 0;
        const bInUser = b.closest && b.closest('[data-testid="User-Name"]') ? 2 : 0;
        const aTxt = String(a.textContent || '').trim() ? 1 : 0;
        const bTxt = String(b.textContent || '').trim() ? 1 : 0;
        return (bInUser + bTxt) - (aInUser + aTxt);
      });
      let injectedCard = false;
      for (const authorLink of authorLinks) {
        let cur = authorLink;
        for (let depth = 0; depth < 10 && cur; depth++) {
          const row = cur.parentElement;
          if (!row || row === card) break;
          const rTag = String(row.tagName || '').toUpperCase();
          if (rTag === 'MAIN' || rTag === 'SECTION' || rTag === 'BODY') break;
          if (seenHeaders.has(row)) break;
          if (!isRowTooTallOrBody(row)) {
            const rightCol = findRightColInRow(row, cur);
            if (rightCol) {
              seenHeaders.add(row);
              seenCards.add(card);
              targets.push(buildTargetEntry(row, cur, rightCol, card, linkInfo, mainTime, getStyleFn));
              injectedCard = true;
              break;
            }
          }
          cur = row;
        }
        if (injectedCard) break;
      }
    }

    if (detailMatch) {
      const detailAuthor = detailMatch[1];
      const detailId = detailMatch[2];
      const focalTarget = targets.find((t) => t.linkInfo && t.linkInfo.id === detailId);
      const focalNode = focalTarget && focalTarget.tweetContainer;
      let domList = null;
      const getDomIdx = (node) => {
        if (!domList) domList = [...scope.querySelectorAll('*')];
        return domList.indexOf(node);
      };
      const isNodeAfter = (refNode, candNode) => {
        if (!refNode || !candNode) return true;
        if (typeof refNode.compareDocumentPosition === 'function') {
          return (refNode.compareDocumentPosition(candNode) & 4) !== 0;
        }
        const rIdx = getDomIdx(refNode);
        const cIdx = getDomIdx(candNode);
        if (rIdx >= 0 && cIdx >= 0) return cIdx > rIdx;
        return true;
      };
      let nearestPrevTarget = null;
      let nearestPrevIdx = -1;
      for (const t of targets) {
        if (!t.linkInfo) continue;
        if (t.linkInfo.id === detailId) continue;
        const afterFocal = focalNode ? isNodeAfter(focalNode, t.tweetContainer) : true;
        if (!afterFocal && focalNode && t.tweetContainer) {
          const cIdx = getDomIdx(t.tweetContainer);
          if (!nearestPrevTarget || cIdx > nearestPrevIdx) {
            nearestPrevTarget = t;
            nearestPrevIdx = cIdx;
          }
          continue;
        }
        if (afterFocal && !t.isReply) {
          const ctx = detectReplyContext(t.tweetContainer, t.headerRow, t.linkInfo, {
            detailReply: true,
            detailAuthor,
          });
          t.isReply = ctx.isReply;
          t.replyToHandles = ctx.replyToHandles;
        }
      }
      if (focalTarget && nearestPrevTarget && !focalTarget.isReply) {
        focalTarget.isReply = true;
        if ((!focalTarget.replyToHandles || !focalTarget.replyToHandles.length) && nearestPrevTarget.linkInfo && nearestPrevTarget.linkInfo.authorHandle) {
          focalTarget.replyToHandles = [nearestPrevTarget.linkInfo.authorHandle];
        }
      }
    }

    return targets;
  }

  function parseQuotedPostHref(href) {
    const status = parseStatusHref(href);
    if (status) return status;
    const m = String(href || '').trim().match(/^(?:https?:\/\/(?:x|twitter)\.com)?\/([A-Za-z0-9_]{1,30})\/article\/(\d+)/i);
    if (!m) return null;
    return { authorHandle: m[1], id: m[2], isArticleUrl: true, url: `https://x.com/${m[1]}/article/${m[2]}` };
  }

  /** 查找外层推文内嵌的引用原帖卡片（兼容 x-web 嵌套 article 与经典 div[role="link"]） */
  function findQuotedTweetTargets(rootDoc, getStyleFn, parentTargets) {
    if (!rootDoc || !rootDoc.querySelectorAll) return [];
    const scope = (rootDoc.querySelector && rootDoc.querySelector('main')) || rootDoc.body || rootDoc;
    const quotedEntries = [];
    const quotedSet = new Set();

    const addQuotedCard = (el, outerArt) => {
      if (!el || el === outerArt || quotedSet.has(el)) return;
      for (const existing of quotedSet) {
        if ((existing.contains && existing.contains(el)) || (el.contains && el.contains(existing))) return;
      }
      quotedSet.add(el);
      quotedEntries.push({ card: el, outerArt });
    };

    for (const outerArt of scope.querySelectorAll('article, [role="article"]')) {
      if (!outerArt || quotedSet.has(outerArt)) continue;
      if (outerArt.parentElement && outerArt.parentElement.closest && outerArt.parentElement.closest('article, [role="article"]')) {
        continue;
      }
      for (const nestedArt of outerArt.querySelectorAll('article, [role="article"]')) {
        if (nestedArt === outerArt) continue;
        if (nestedArt.querySelector && nestedArt.querySelector('[data-testid="User-Name"], .x-middot-group, a[href*="/status/"], a[href*="/article/"], time')) {
          addQuotedCard(nestedArt, outerArt);
        }
      }
      for (const cand of outerArt.querySelectorAll('[role="link"]')) {
        const tag = String(cand.tagName || '').toUpperCase();
        if (tag === 'A' || tag === 'BUTTON') continue;
        if (!cand.querySelector || !cand.querySelector('[data-testid="User-Name"], .x-middot-group')) continue;
        addQuotedCard(cand, outerArt);
      }
    }

    const targets = [];
    const parents = Array.isArray(parentTargets) ? parentTargets : [];

    for (const entry of quotedEntries) {
      const card = entry.card;
      const outerArt = entry.outerArt;
      const userName = card.querySelector && (card.querySelector('[data-testid="User-Name"]') || card.querySelector('.x-middot-group'));
      if (!userName) continue;

      let headerRow = null;
      let cur = userName.parentElement;
      for (let depth = 0; depth < 4 && cur && cur !== card; depth++) {
        if (!isRowTooTallOrBody(cur) && isHorizFlexEl(cur, getStyleFn)) {
          headerRow = cur;
          break;
        }
        cur = cur.parentElement;
      }
      if (!headerRow && isHorizFlexEl(userName, getStyleFn) && !isRowTooTallOrBody(userName)) {
        headerRow = userName;
      }
      if (!headerRow) headerRow = userName.parentElement || userName;
      if (!headerRow) continue;

      let timeEl = null;
      let linkInfo = null;
      if (card.querySelectorAll) {
        for (const a of card.querySelectorAll('a[href*="/status/"], a[href*="/article/"]')) {
          const parsed = parseQuotedPostHref(a.getAttribute && a.getAttribute('href'));
          if (!parsed) continue;
          linkInfo = parsed;
          const tNode = a.querySelector && a.querySelector('time');
          if (tNode) timeEl = tNode;
          if (!parsed.isArticleUrl) break;
        }
        if (!timeEl) timeEl = card.querySelector('time') || null;
      }

      let parentTweetId = '';
      const matchedParent = parents.find((pt) => pt && pt.tweetContainer && pt.tweetContainer.contains && pt.tweetContainer.contains(card));
      if (matchedParent && matchedParent.linkInfo && matchedParent.linkInfo.id) {
        parentTweetId = String(matchedParent.linkInfo.id);
      } else if (outerArt && outerArt.querySelectorAll) {
        for (const a of outerArt.querySelectorAll('a[href*="/status/"]')) {
          if (isInsideQuotedCard(a, outerArt)) continue;
          const parsed = parseStatusHref(a.getAttribute && a.getAttribute('href'));
          if (parsed && parsed.id) {
            parentTweetId = String(parsed.id);
            break;
          }
        }
      }

      if (!linkInfo && !parentTweetId) continue;

      targets.push({
        headerRow,
        userCol: userName,
        rightCol: null,
        insertParent: headerRow,
        insertBefore: null,
        insertMode: 'quotedAppend',
        tweetContainer: card,
        linkInfo,
        parentTweetId,
        timeEl,
        isReply: false,
        replyToHandles: [],
        isQuoted: true,
      });
    }

    return targets;
  }

  function findInlineReplyComposerTargets(rootDoc, getStyleFn, opts) {
    if (!rootDoc || !rootDoc.querySelectorAll) return [];
    const detailMatch = String((opts && opts.pathname) || '').match(/^\/([A-Za-z0-9_]+)\/status\/(\d+)/i);
    if (!detailMatch) return [];
    const scope = (rootDoc.querySelector && rootDoc.querySelector('main')) || rootDoc.body || rootDoc;

    let candidates = [...scope.querySelectorAll('[data-testid="tweetButtonInline"]')].filter(
      (b) => !(b.closest && b.closest('[role="dialog"]'))
    );
    if (!candidates.length) {
      candidates = [...scope.querySelectorAll('button, [role="button"]')].filter((b) => {
        if (b.hasAttribute && (b.hasAttribute('data-xguru-write-btn') || b.hasAttribute('data-xguru-inline-reply-btn'))) return false;
        if (b.closest && (b.closest('[role="dialog"]') || b.closest('article') || b.closest('[data-xguru-write-btn]'))) return false;
        const txt = String(b.textContent || '').replace(/\s+/g, ' ').trim();
        return /^(?:回复|Reply)$/i.test(txt);
      });
    }

    const targets = [];
    const seenContainers = new Set();
    for (const replySubmitBtn of candidates) {
      const isInlineTestId = replySubmitBtn.getAttribute && replySubmitBtn.getAttribute('data-testid') === 'tweetButtonInline';
      let composerContainer = null;
      let cur = replySubmitBtn.parentElement;
      for (let depth = 0; depth < 8 && cur; depth++) {
        const tag = String(cur.tagName || '').toUpperCase();
        if (tag === 'MAIN' || tag === 'SECTION' || tag === 'BODY') break;
        const hasEditor = cur.querySelector && cur.querySelector('[data-testid="tweetTextarea_0"], [role="textbox"], [contenteditable="true"]');
        const txt = String(cur.textContent || '');
        if (hasEditor || /发布你的回复|Post your reply/i.test(txt)) {
          composerContainer = cur;
          break;
        }
        cur = cur.parentElement;
      }
      if (!composerContainer && isInlineTestId) {
        let fb = replySubmitBtn.parentElement;
        for (let d = 0; d < 4 && fb && fb.parentElement; d++) {
          const pTag = String(fb.parentElement.tagName || '').toUpperCase();
          if (pTag === 'MAIN' || pTag === 'SECTION' || pTag === 'BODY') break;
          if (fb.getAttribute && fb.getAttribute('data-testid') === 'cellInnerDiv') break;
          fb = fb.parentElement;
        }
        if (fb && fb !== scope) composerContainer = fb;
      }
      if (!composerContainer || seenContainers.has(composerContainer)) continue;
      seenContainers.add(composerContainer);

      let insertNode = replySubmitBtn;
      for (let depth = 0; depth < 4 && insertNode && insertNode.parentElement; depth++) {
        const parent = insertNode.parentElement;
        if (isHorizFlexEl(parent, getStyleFn)) break;
        if (parent === composerContainer) break;
        insertNode = parent;
      }
      const insertParent = insertNode.parentElement || replySubmitBtn.parentElement;
      if (!insertParent) continue;
      targets.push({
        replySubmitBtn,
        composerContainer,
        insertParent,
        insertBefore: insertNode,
        detailAuthor: detailMatch[1],
        detailId: detailMatch[2],
      });
    }
    return targets;
  }

  function extractTweetFromContainer(target, acct) {
    if (!target || !target.linkInfo) return null;
    const { linkInfo, tweetContainer, userCol, headerRow, timeEl } = target;
    const replyCtx = (typeof target.isReply === 'boolean')
      ? { isReply: target.isReply, replyToHandles: Array.isArray(target.replyToHandles) ? target.replyToHandles : [] }
      : detectReplyContext(tweetContainer, headerRow, linkInfo);
    const timeText = String((timeEl && timeEl.textContent) || '').trim();
    const scope = (tweetContainer && tweetContainer.querySelector && tweetContainer.querySelector('[data-testid="User-Name"]')) || userCol;
    let authorName = linkInfo.authorHandle;
    if (scope && scope.querySelectorAll) {
      const spanTxt = [...scope.querySelectorAll('span')]
        .map((s) => String(s.textContent || '').trim())
        .find((t) => t && !t.startsWith('@') && t !== '·' && t !== timeText);
      if (spanTxt) authorName = spanTxt;
    }

    let text = '';
    if (tweetContainer && tweetContainer.querySelectorAll) {
      for (const tn of tweetContainer.querySelectorAll('[data-testid="tweetText"]')) {
        if (isInsideQuotedCard(tn, tweetContainer)) continue;
        const t = String(tn.innerText || tn.textContent || '').trim();
        if (t) text = text ? `${text}\n${t}` : t;
      }
      if (!text) {
        const picked = [];
        for (const ln of tweetContainer.querySelectorAll('[lang]')) {
          if (headerRow && headerRow.contains && headerRow.contains(ln)) continue;
          if (ln.closest && (ln.closest('[role="group"]') || ln.closest('[data-xguru-write-btn]'))) continue;
          if (isInsideQuotedCard(ln, tweetContainer)) continue;
          if (picked.some((p) => p.contains && p.contains(ln))) continue;
          const t = String(ln.innerText || ln.textContent || '').trim();
          if (t && !REPLY_INDICATOR_RE.test(t)) {
            picked.push(ln);
            text = text ? `${text}\n${t}` : t;
          }
        }
      }
      if (!text) {
        const fb = tweetContainer.querySelector('[data-testid="article-title"], [data-testid="card.wrapper"]');
        if (fb && !isInsideQuotedCard(fb, tweetContainer)) {
          text = String(fb.innerText || fb.textContent || '').trim();
        }
      }
    }

    let cached = null;
    if (acct && acct.radar && Array.isArray(acct.radar.items)) {
      cached = acct.radar.items.find((x) => String(x.id) === linkInfo.id) || null;
    }
    if (!cached && acct && acct.benchmarks && Array.isArray(acct.benchmarks.list)) {
      for (const bm of acct.benchmarks.list) {
        const hit = bm && Array.isArray(bm.posts) && bm.posts.find((p) => String(p.id) === linkInfo.id);
        if (hit) { cached = hit; break; }
      }
    }

    return {
      id: linkInfo.id,
      url: linkInfo.url,
      authorHandle: linkInfo.authorHandle,
      authorName,
      text: text || (cached && cached.text) || '',
      translatedText: (cached && cached.translatedText) || '',
      translatedLang: (cached && cached.translatedLang) || '',
      views: cached && Number.isFinite(cached.views) ? cached.views : 0,
      velocity: cached && Number.isFinite(cached.velocity) ? cached.velocity : 0,
      sourceType: 'timeline',
      isReply: Boolean(replyCtx.isReply),
      replyToHandles: replyCtx.replyToHandles || [],
    };
  }

  function cleanGraphTweetText(raw) {
    return String(raw || '').replace(/https:\/\/t\.co\/\w+/g, '').trim();
  }

  function extractGraphTweetTranslation(tweet, originalText) {
    const trBox = (tweet && (tweet.grok_translated_post_with_availability || tweet.grokTranslatedPostWithAvailability)) || null;
    if (!trBox || typeof trBox !== 'object') {
      return { translatedText: '', translatedLang: '' };
    }
    const avail = trBox.is_available !== undefined ? trBox.is_available : trBox.isAvailable;
    if (avail === false) return { translatedText: '', translatedLang: '' };
    const data = (trBox.data && typeof trBox.data === 'object') ? trBox.data : trBox;
    const rawTrans = data.translation || data.preview_translation || data.previewTranslation || '';
    const translatedText = cleanGraphTweetText(rawTrans);
    if (!translatedText || translatedText === originalText) {
      return { translatedText: '', translatedLang: '' };
    }
    return {
      translatedText,
      translatedLang: String(data.destination_language || data.destinationLanguage || '').trim(),
    };
  }

  function extractGraphTweetNode(result) {
    if (!result || typeof result !== 'object') return null;
    const tweet = result.tweet || result;
    const legacy = tweet.legacy || {};
    const id = String(legacy.id_str || tweet.rest_id || '');
    if (!id) return null;
    const uRes = (tweet.core && tweet.core.user_results && tweet.core.user_results.result)
      || (tweet.core && tweet.core.userResult && tweet.core.userResult.result)
      || (tweet.author && tweet.author.result)
      || null;
    const uLegacy = (uRes && uRes.legacy) || {};
    const uCore = (uRes && uRes.core) || {};
    const authorHandle = String(uLegacy.screen_name || uCore.screen_name || uCore.screenName || '').trim();
    const authorName = String(uLegacy.name || uCore.name || authorHandle).trim();
    const rawAv = (uRes && uRes.avatar && (uRes.avatar.image_url || uRes.avatar.imageUrl))
      || uLegacy.profile_image_url_https || uLegacy.profile_image_url || '';
    const authorAvatar = typeof rawAv === 'string' && rawAv.startsWith('http') ? rawAv : '';
    const parsedTime = legacy.created_at ? Date.parse(legacy.created_at) : 0;
    const createdAt = Number.isFinite(parsedTime) && parsedTime > 0 ? parsedTime : 0;
    const noteText = tweet.note_tweet && tweet.note_tweet.note_tweet_results && tweet.note_tweet.note_tweet_results.result && tweet.note_tweet.note_tweet_results.result.text;
    const artRes = tweet.article && tweet.article.article_results && tweet.article.article_results.result;
    const articleTitle = artRes ? String(artRes.title || artRes.preview_text || '').trim() : '';
    const rawText = cleanGraphTweetText(noteText || legacy.full_text || articleTitle || '');
    const text = artRes && articleTitle && !rawText.includes(articleTitle)
      ? `${articleTitle}${rawText ? ' — ' + rawText : ''}`
      : rawText;
    const tr = extractGraphTweetTranslation(tweet, text);
    return {
      id,
      authorHandle,
      authorName,
      authorAvatar,
      isBlueVerified: (uRes?.is_blue_verified ?? uRes?.isBlueVerified ??
        uRes?.verification?.is_blue_verified ?? uRes?.verification?.isBlueVerified) === true,
      verifiedType: String(uLegacy.verified_type || uRes?.verified_type || uRes?.verifiedType ||
        uRes?.verification?.verified_type || uRes?.verification?.verifiedType || ''),
      protectedAuthor: Boolean(uLegacy.protected || (uRes && uRes.privacy && uRes.privacy.protected)),
      createdAt,
      text,
      translatedText: tr.translatedText,
      translatedLang: tr.translatedLang,
      inReplyToStatusId: String(legacy.in_reply_to_status_id_str || tweet.inReplyToStatusId || ''),
      inReplyToScreenName: String(legacy.in_reply_to_screen_name || ''),
      conversationId: String(legacy.conversation_id_str || ''),
      quotedStatusId: String(legacy.quoted_status_id_str || ''),
    };
  }

  function extractTweetGraphFromJson(json) {
    const byId = new Map();
    const orderedIds = [];
    const seenOrder = new Set();
    const pushOrder = (id) => {
      if (!id || seenOrder.has(id)) return;
      seenOrder.add(id);
      orderedIds.push(id);
    };
    const saveNode = (node) => {
      if (!node || !node.id) return;
      const prev = byId.get(node.id);
      if (!prev || (node.text && node.text.length > (prev.text || '').length)) {
        byId.set(node.id, Object.assign({}, prev || {}, node, {
          text: node.text || (prev && prev.text) || '',
          translatedText: node.translatedText || (prev && prev.translatedText) || '',
          translatedLang: node.translatedLang || (prev && prev.translatedLang) || '',
          authorHandle: node.authorHandle || (prev && prev.authorHandle) || '',
          authorName: node.authorName || (prev && prev.authorName) || '',
          authorAvatar: node.authorAvatar || (prev && prev.authorAvatar) || '',
          createdAt: node.createdAt || (prev && prev.createdAt) || 0,
          inReplyToStatusId: node.inReplyToStatusId || (prev && prev.inReplyToStatusId) || '',
          inReplyToScreenName: node.inReplyToScreenName || (prev && prev.inReplyToScreenName) || '',
          conversationId: node.conversationId || (prev && prev.conversationId) || '',
          quotedStatusId: node.quotedStatusId || (prev && prev.quotedStatusId) || '',
        }));
      }
    };

    if (!json || typeof json !== 'object') return { byId, orderedIds };

    if (json.globalObjects && json.globalObjects.tweets && typeof json.globalObjects.tweets === 'object') {
      const users = (json.globalObjects && json.globalObjects.users) || {};
      for (const [tid, tw] of Object.entries(json.globalObjects.tweets)) {
        if (!tw || typeof tw !== 'object') continue;
        const id = String(tw.id_str || tid || '');
        if (!id) continue;
        const uid = String(tw.user_id_str || tw.user_id || '');
        const u = (uid && users[uid]) || {};
        const noteRest = tw.note_tweet && tw.note_tweet.note_tweet_results && tw.note_tweet.note_tweet_results.result && tw.note_tweet.note_tweet_results.result.text;
        const parsedTime = tw.created_at ? Date.parse(tw.created_at) : 0;
        const rawAv = u.profile_image_url_https || u.profile_image_url || '';
        saveNode({
          id,
          isBlueVerified: u.is_blue_verified === true || u.ext_is_blue_verified === true,
          verifiedType: u.verified_type || u.ext_verified_type || '',
          protectedAuthor: !!u.protected,
          authorHandle: String(u.screen_name || '').trim(),
          authorName: String(u.name || u.screen_name || '').trim(),
          authorAvatar: typeof rawAv === 'string' && rawAv.startsWith('http') ? rawAv : '',
          createdAt: Number.isFinite(parsedTime) && parsedTime > 0 ? parsedTime : 0,
          text: cleanGraphTweetText(noteRest || tw.full_text || tw.text || ''),
          translatedText: '',
          translatedLang: '',
          inReplyToStatusId: String(tw.in_reply_to_status_id_str || ''),
          inReplyToScreenName: String(tw.in_reply_to_screen_name || ''),
          conversationId: String(tw.conversation_id_str || ''),
          quotedStatusId: String(tw.quoted_status_id_str || ''),
        });
      }
    }

    const collectConversationOrder = (obj) => {
      const instrs = (obj && obj.data && obj.data.threaded_conversation_with_injections_v2 && obj.data.threaded_conversation_with_injections_v2.instructions) || [];
      if (!Array.isArray(instrs)) return;
      const readTweetIdFromItem = (ic) => {
        const res = ic && ((ic.tweet_results && ic.tweet_results.result) || (ic.tweetResult && ic.tweetResult.result));
        const tw = res && (res.tweet || res);
        return tw ? String((tw.legacy && tw.legacy.id_str) || tw.rest_id || '') : '';
      };
      for (const ins of instrs) {
        const entries = Array.isArray(ins && ins.entries) ? ins.entries : [];
        for (const entry of entries) {
          const content = entry && entry.content;
          if (!content) continue;
          if (content.itemContent) pushOrder(readTweetIdFromItem(content.itemContent));
          const items = Array.isArray(content.items) ? content.items : [];
          for (const sub of items) {
            const ic = sub && sub.item && sub.item.itemContent;
            if (ic) pushOrder(readTweetIdFromItem(ic));
          }
        }
      }
    };
    collectConversationOrder(json);

    function walk(obj) {
      if (!obj || typeof obj !== 'object') return;
      const res = (obj.tweet_results && obj.tweet_results.result)
        || (obj.tweetResult && obj.tweetResult.result)
        || (obj.tweetResults && obj.tweetResults.result)
        || (obj.quoted_status_result && obj.quoted_status_result.result);
      if (res) {
        const node = extractGraphTweetNode(res);
        if (node) saveNode(node);
      }
      if (Array.isArray(obj)) {
        for (let i = 0; i < obj.length; i++) walk(obj[i]);
      } else {
        const keys = Object.keys(obj);
        for (let i = 0; i < keys.length; i++) {
          const v = obj[keys[i]];
          if (v && typeof v === 'object') walk(v);
        }
      }
    }
    walk(json);
    return { byId, orderedIds };
  }

  function resolveThreadContext(focalId, opts) {
    const o = opts || {};
    const idStr = String(focalId || '');
    const graphMap = o.graphMap;
    const acct = o.acct;
    const domAncestors = Array.isArray(o.domAncestors) ? o.domAncestors : [];
    const orderedIds = Array.isArray(o.orderedIds) ? o.orderedIds : [];

    const readGraph = (id) => {
      if (!id || !graphMap) return null;
      if (typeof graphMap.get === 'function') return graphMap.get(id) || null;
      if (typeof graphMap === 'object') return graphMap[id] || null;
      return null;
    };

    const lookupTweet = (id) => {
      const k = String(id || '');
      if (!k) return null;
      const g = readGraph(k);
      if (g) return g;
      if (acct && Array.isArray(acct.posts)) {
        const hit = acct.posts.find((p) => p && String(p.id) === k);
        if (hit && (hit.text || hit.title)) {
          return {
            id: k,
            authorHandle: acct.handle || '',
            authorName: acct.displayName || acct.handle || '',
            text: String(hit.text || hit.title || '').trim(),
            translatedText: '',
            translatedLang: '',
            inReplyToStatusId: '',
            conversationId: '',
          };
        }
      }
      if (acct && acct.radar && Array.isArray(acct.radar.items)) {
        const hit = acct.radar.items.find((x) => x && String(x.id) === k);
        if (hit && (hit.text || hit.translatedText)) {
          return {
            id: k,
            authorHandle: hit.authorHandle || '',
            authorName: hit.authorName || hit.authorHandle || '',
            text: String(hit.text || '').trim(),
            translatedText: String(hit.translatedText || ''),
            translatedLang: String(hit.translatedLang || ''),
            inReplyToStatusId: '',
            conversationId: '',
          };
        }
      }
      if (acct && acct.benchmarks && Array.isArray(acct.benchmarks.list)) {
        for (const bm of acct.benchmarks.list) {
          const hit = bm && Array.isArray(bm.posts) && bm.posts.find((p) => p && String(p.id) === k);
          if (hit && (hit.text || hit.translatedText)) {
            return {
              id: k,
              authorHandle: bm.handle || '',
              authorName: bm.name || bm.handle || '',
              text: String(hit.text || '').trim(),
              translatedText: String(hit.translatedText || ''),
              translatedLang: String(hit.translatedLang || ''),
              inReplyToStatusId: '',
              conversationId: '',
            };
          }
        }
      }
      return null;
    };

    const focalNode = lookupTweet(idStr);
    const chain = [];
    const visited = new Set(idStr ? [idStr] : []);
    let curId = focalNode && focalNode.inReplyToStatusId ? String(focalNode.inReplyToStatusId) : '';
    for (let step = 0; step < 4 && curId; step++) {
      if (visited.has(curId)) break;
      visited.add(curId);
      const node = lookupTweet(curId);
      if (!node) break;
      if (node.text || node.translatedText) chain.unshift(node);
      curId = node.inReplyToStatusId ? String(node.inReplyToStatusId) : '';
    }

    const convId = focalNode && focalNode.conversationId ? String(focalNode.conversationId) : '';
    if (convId && convId !== idStr && !visited.has(convId)) {
      const rootNode = lookupTweet(convId);
      if (rootNode && (rootNode.text || rootNode.translatedText)) {
        chain.unshift(rootNode);
      }
    }

    let rawList = chain;
    if (!rawList.length && domAncestors.length) {
      rawList = domAncestors.filter((item) => item && String(item.id || '') !== idStr && (String(item.text || '').trim() || String(item.translatedText || '').trim()));
    }
    if (!rawList.length && orderedIds.length && idStr) {
      const fIdx = orderedIds.indexOf(idStr);
      if (fIdx > 0) {
        const prior = [];
        for (let i = 0; i < fIdx; i++) {
          const n = lookupTweet(orderedIds[i]);
          if (n && (n.text || n.translatedText)) prior.push(n);
        }
        rawList = prior;
      }
    }

    let capped = rawList;
    if (capped.length > 3) {
      capped = [capped[0], capped[capped.length - 2], capped[capped.length - 1]];
    }
    const threadContext = capped.map((item, idx) => ({
      id: String(item.id || ''),
      authorHandle: String(item.authorHandle || ''),
      authorName: String(item.authorName || item.authorHandle || ''),
      text: String(item.text || ''),
      translatedText: String(item.translatedText || ''),
      translatedLang: String(item.translatedLang || ''),
      role: idx === 0 ? 'root' : 'parent',
    }));

    return {
      focalUpdate: focalNode || null,
      threadContext,
    };
  }

  function extractThreadContextFromTargets(target, allTargets, acct, opts) {
    if (!target || !target.linkInfo || !Array.isArray(allTargets) || !allTargets.length) return [];
    const detailMatch = String((opts && opts.pathname) || '').match(/^\/([A-Za-z0-9_]+)\/status\/(\d+)/i);
    if (!detailMatch) return [];
    const detailId = detailMatch[2];
    const targetIdx = allTargets.indexOf(target);
    if (targetIdx <= 0) return [];
    const focalIdx = allTargets.findIndex((t) => t && t.linkInfo && t.linkInfo.id === detailId);

    let candidates;
    if (target.linkInfo.id === detailId) {
      candidates = allTargets.slice(0, targetIdx);
    } else if (focalIdx >= 0 && targetIdx > focalIdx) {
      candidates = allTargets.slice(0, focalIdx + 1);
    } else {
      return [];
    }

    const out = [];
    for (const cand of candidates) {
      if (!cand || !cand.linkInfo || cand.linkInfo.id === target.linkInfo.id) continue;
      const item = extractTweetFromContainer(cand, acct);
      if (!item || (!String(item.text || '').trim() && !String(item.translatedText || '').trim())) continue;
      out.push({
        id: item.id,
        authorHandle: item.authorHandle,
        authorName: item.authorName,
        text: item.text,
        translatedText: item.translatedText,
        translatedLang: item.translatedLang,
      });
    }
    if (out.length > 3) {
      return [out[0], out[out.length - 2], out[out.length - 1]].map((item, i) => Object.assign({}, item, {
        role: i === 0 ? 'root' : 'parent',
      }));
    }
    return out.map((item, i) => Object.assign({}, item, {
      role: i === 0 ? 'root' : 'parent',
    }));
  }

  function topFormulaSliceKey(opts) {
    const o = opts || {};
    const kind = o.kind === 'article' ? 'article' : 'post';
    const rangeDays = Number(o.rangeDays) === 7 ? 7 : 30;
    const sortBy = o.sortBy === 'engagementRate' ? 'engagementRate' : 'impressions';
    const lang = String(o.lang || 'zh').toLowerCase().startsWith('en') ? 'en' : 'zh';
    return `${kind}:${rangeDays}:${sortBy}:${lang}`;
  }

  function topPostsSignature(posts) {
    if (!Array.isArray(posts) || !posts.length) return '';
    return posts.slice(0, 5).map((p) => String((p && p.id) || '').trim()).filter(Boolean).join(',');
  }

  function shouldRefreshTopFormula(opts) {
    const o = opts || {};
    const count = Number(o.topCount) || 0;
    if (count < TOP_FORMULA_MIN_POSTS) return { refresh: false, reason: 'too_few' };
    if (o.force) return { refresh: true, reason: 'manual' };
    const entry = o.entry && typeof o.entry === 'object' ? o.entry : null;
    if (!entry || !Array.isArray(entry.bullets) || !entry.bullets.length) {
      return { refresh: true, reason: 'missing' };
    }
    if (Number(entry.v) !== TOP_FORMULA_VERSION || !Array.isArray(entry.topics) || !entry.topics.length) {
      return { refresh: true, reason: 'upgrade' };
    }
    const now = Number.isFinite(o.now) ? o.now : Date.now();
    const age = now - (Number(entry.updatedAt) || 0);
    if (age >= TOP_FORMULA_TTL_MS) return { refresh: true, reason: 'expired' };
    const sig = String(o.topSig || '');
    if (sig && sig !== String(entry.topSig || '') && age >= TOP_FORMULA_CHANGE_COOLDOWN_MS) {
      return { refresh: true, reason: 'top_changed' };
    }
    return { refresh: false, reason: 'fresh' };
  }

  function fmtCompactNum(n, isEn) {
    const num = Number(n) || 0;
    if (num >= 10000) return isEn ? `${(num / 1000).toFixed(1)}K` : `${(num / 10000).toFixed(1)}万`;
    if (isEn && num >= 1000) return `${(num / 1000).toFixed(1)}K`;
    return String(Math.round(num));
  }

  function fmtHourHHMM(ms, tz) {
    if (!Number.isFinite(ms) || ms <= 0) return '';
    const T = TZ();
    if (tz && T && typeof T.fmtHM === 'function') return T.fmtHM(ms, tz);
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function buildTopFormulaPrompt(opts) {
    const o = opts || {};
    const tz = o.tz || null;
    const isEn = String(o.lang || 'zh').toLowerCase().startsWith('en');
    const isArticle = o.kind === 'article';
    const rangeDays = Number(o.rangeDays) === 7 ? 7 : 30;
    const sortBy = o.sortBy === 'engagementRate' ? 'engagementRate' : 'impressions';
    const top = Array.isArray(o.topPosts) ? o.topPosts.slice(0, 5) : [];
    const statsFacts = Array.isArray(o.statsFacts) ? o.statsFacts.filter(Boolean) : [];

    const postLines = top.map((p, idx) => {
      const imp = fmtCompactNum(p && p.impressions, isEn);
      const ratePct = ((Number(p && p.rate) || 0) * 100).toFixed(1);
      const saves = Number(p && p.bookmarks) || 0;
      const media = (p && p.media) || 'none';
      const hhmm = fmtHourHHMM(Number(p && p.createdAt), tz);
      const body = String((p && (p.fullText || p.text || p.title)) || '').replace(/\s+/g, ' ').trim().slice(0, 280);
      if (isEn) {
        return `[${idx + 1}] Views ${imp} | Eng ${ratePct}%${saves ? ` | Saves ${saves}` : ''}${media !== 'none' ? ` | Media: ${media}` : ''}${hhmm ? ` | Time: ${hhmm}` : ''}\n${body || '(no text)'}`;
      }
      const mediaZh = media === 'video' ? '视频' : media === 'image' ? '图片' : '纯文字';
      return `[${idx + 1}] 曝光 ${imp} | 互动率 ${ratePct}%${saves ? ` | 收藏 ${saves}` : ''} | 形式 ${mediaZh}${hhmm ? ` | 发布 ${hhmm}` : ''}\n${body || '（无文字）'}`;
    }).join('\n\n');

    const factsText = statsFacts.length
      ? statsFacts.join(' · ')
      : (isEn ? '(none)' : '（暂无）');

    if (isEn) {
      const sliceLabel = `${isArticle ? 'Articles' : 'Posts'}, last ${rangeDays}d, sorted by ${sortBy === 'engagementRate' ? 'engagement rate' : 'views'}`;
      return [
        `Distill the shared viral formula behind this X creator's top ${top.length} ${sliceLabel}, AND propose 3 concrete upcoming post topics tailored to what already resonates with their audience.`,
        'Focus on concrete copy hooks, topic angles, post structure, media/length, and timing—write like a sharp strategist, no fluff.',
        '',
        `[Quantitative Baseline] ${factsText}`,
        '',
        '[Top Posts]',
        postLines,
        '',
        '[Output Format]',
        'Output ONLY these two tagged sections (no intro, no conclusion, no markdown fences, avoid buzzwords and em-dashes):',
        '[FORMULA]',
        '- Hook & Topic: <what opening pattern or subject makes readers stop, <=110 chars>',
        '- Structure & Angle: <how value, contrast, or takeaways are delivered, <=110 chars>',
        '- Execution Signal: <specific actionable pattern from media, saves, or posting window, <=110 chars>',
        '[TOPICS]',
        '- <Concrete next topic 1 ready to draft, 28-75 chars>',
        '- <Concrete next topic 2 ready to draft, 28-75 chars>',
        '- <Concrete next topic 3 ready to draft, 28-75 chars>',
      ].join('\n');
    }

    const sliceLabelZh = `${isArticle ? '文章' : '短帖'} · 近 ${rangeDays} 天 · 按${sortBy === 'engagementRate' ? '互动率' : '曝光'}排序`;
    return [
      `请以资深 X 增长拆解顾问视角，提炼这 ${top.length} 条高表现内容（${sliceLabelZh}）真正跑出来的共性「爆款公式」，并顺带给出 3 个近期最值得写的新选题方向。`,
      '公式看真实标题/开头钩子、选题切入、行文结构、配图/时长与发布窗口；选题要贴合该账号已验证的受众胃口、拿到就能直接写，不要客套或编造虚假战绩。',
      '',
      `【客观统计特征】${factsText}`,
      '',
      '【Top 爆款样本】',
      postLines,
      '',
      '【输出格式要求】',
      '严格只输出以下两段（不要代码块、不要前后总结，禁止使用“——”和“不是……而是……”句式）：',
      '[FORMULA]',
      '- 开头/选题：<首句怎么截停注意力或抓哪类信息差，不超过 42 字>',
      '- 结构/表达：<怎么展开实操细节、对比或清单促成互动/收藏，不超过 42 字>',
      '- 动作建议：<结合配图、字数或发布时段给出一条下次可直接照做的规律，不超过 42 字>',
      '[TOPICS]',
      '- <近期可写选题 1：具体到能直接填入“创作选题”开写，10–26 字>',
      '- <近期可写选题 2：具体到能直接填入“创作选题”开写，10–26 字>',
      '- <近期可写选题 3：具体到能直接填入“创作选题”开写，10–26 字>',
    ].join('\n');
  }

  function cleanFormulaLine(line) {
    return String(line || '')
      .replace(/^(?:[-*•]+|\d+[.)、])\s*/, '')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .trim();
  }

  function parseTopFormulaResponse(rawText) {
    let text = String(rawText || '').trim();
    if (!text) return null;
    const fenced = text.match(/```(?:[\w-]+)?\s*([\s\S]*?)```/);
    if (fenced && fenced[1]) text = fenced[1].trim();
    const lines = text.replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim()).filter((l) => l && !/^```/.test(l));

    const bullets = [];
    const topics = [];
    let section = 'none';
    const formulaHdrRe = /^(?:\[?\s*FORMULA\s*\]?|【?\s*(?:爆款公式|公式提炼|爆款公式解读)\s*】?)\s*[:：]?$/i;
    const topicHdrRe = /^(?:\[?\s*TOPICS?\s*\]?|【?\s*(?:近期建议选题|建议选题|推荐选题|选题方向|近期可写选题|Next\s+topic\s+ideas|Recommended\s+Topics?)\s*】?)\s*[:：]?$/i;

    for (const raw of lines) {
      const bare = raw.replace(/\*\*/g, '').trim();
      if (formulaHdrRe.test(bare)) {
        section = 'formula';
        continue;
      }
      if (topicHdrRe.test(bare)) {
        section = 'topics';
        continue;
      }
      const cleaned = cleanFormulaLine(raw);
      if (cleaned.length < 4 || /^(?:输出|Output)[:：]?$/i.test(cleaned)) continue;
      if (section === 'topics') {
        const cleanTopic = cleaned.replace(/^["'“「【]+|["'”」】]+$/g, '').trim().slice(0, 80);
        if (cleanTopic) topics.push(cleanTopic);
      } else {
        if (cleaned.length >= 6) bullets.push(cleaned.slice(0, 160));
      }
    }

    if (!bullets.length && !topics.length) return null;
    const finalBullets = bullets.slice(0, 3);
    const finalTopics = topics.slice(0, 3);
    if (!finalBullets.length) return null;
    return { bullets: finalBullets, topics: finalTopics, text: finalBullets.join('\n') };
  }

  const api = {
    TEMPLATES,
    REPLY_TEMPLATES,
    VOICE_NATIVE_TEMPLATE,
    MAX_PERSONA_LEN,
    MAX_IDEA_LEN,
    MAX_TOPIC_LEN,
    TOP_FORMULA_MIN_POSTS,
    TOP_FORMULA_CHANGE_COOLDOWN_MS,
    TOP_FORMULA_TTL_MS,
    TOP_FORMULA_VERSION,
    normalizePersona,
    normalizeIdea,
    normalizeTopic,
    pickSourceText,
    parseStatusHref,
    isInsideQuotedCard,
    detectReplyContext,
    findFeedTweetTargets,
    findQuotedTweetTargets,
    findInlineReplyComposerTargets,
    extractTweetFromContainer,
    extractTweetGraphFromJson,
    resolveThreadContext,
    extractThreadContextFromTargets,
    getTemplatesForMode,
    getTemplate,
    extractDna,
    buildVoiceContextLines,
    buildDraftPrompt,
    buildStyleCardPrompt,
    parseStyleCardResponse,
    buildBreakdownPrompt,
    parseBreakdownResponse,
    buildBreakdownIdeaSeed,
    buildDraftCacheKey,
    parseDraftResponse,
    topFormulaSliceKey,
    topPostsSignature,
    shouldRefreshTopFormula,
    buildTopFormulaPrompt,
    parseTopFormulaResponse,
    PEEK_PROFILES,
    ensureCopilotState,
    calcSnoozeUntil,
    shouldAutoPeek,
    markPeekShown,
    recordAdoptedDraft,
    reconcileAdopted,
    summarizeVoicePerformance,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { copilot: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
