'use strict';

/**
 * Configurações principais da calculadora.
 * Altere o número de WhatsApp ou textos aqui sem precisar mexer na lógica.
 */
const CONFIG = {
  BRAND_NAME: 'GARCIA NUTRIÇÃO',
  WHATSAPP_NUMBER: '5521966887924', // Código do país + DDD + número (somente dígitos)
  KCAL_PER_KG: 7700, // 1 kg de gordura corporal ≈ 7.700 kcal
  WEEKLY_LOSS_RATE: 0.01, // 1% do peso corporal por semana
  MIN_SAFE_DIET_KCAL: 1400, // Abaixo desse valor não exibe calorias da dieta
  MAX_DAYS: 730,
  MAX_WEEKS: 104,
  MAX_MONTHS: 24,
  ACTIVITY_LEVELS: [
    {
      factor: 1.2,
      label: 'Completamente sedentário',
      description: 'Sem treino • Sem cardio • Trabalho sentado'
    },
    {
      factor: 1.4,
      label: 'Parcialmente sedentário',
      description: 'Iniciante no treino • Pouco/nenhum cardio • Trabalho sentado'
    },
    {
      factor: 1.5,
      label: 'Levemente sedentário',
      description: 'Boa experiência de treino • Pouco/nenhum cardio • Trabalho sentado • ~5.000 passos/dia'
    },
    {
      factor: 1.6,
      label: 'Levemente ativo',
      description: 'Treina bem • Cardio 30–40 min/dia • Trabalho sentado • ~5.000 passos/dia'
    },
    {
      factor: 1.7,
      label: 'Parcialmente ativo',
      description: 'Treina bem • Cardio +40 min/dia • Trabalho ativo • ~7.000 passos/dia'
    },
    {
      factor: 1.8,
      label: 'Ativo',
      description: 'Treina bem • Cardio +40 min/dia • Trabalho ativo • ~10.000 passos/dia'
    },
    {
      factor: 2.0,
      label: 'Muito ativo',
      description: 'Treina muito bem • Cardio +1h/dia • Trabalho muito ativo • +13.000 passos/dia'
    }
  ]
};

const DAY_MS = 86400000;

/**
 * Converte texto decimal (aceita vírgula ou ponto) em número finito.
 */
function parseDecimalInput(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
  if (typeof raw !== 'string') return NaN;
  const normalized = raw.trim().replace(/\s+/g, '').replace(',', '.');
  if (!normalized || !/^\d+(\.\d+)?$/.test(normalized)) return NaN;
  return Number(normalized);
}

function getTodayUTC(now = new Date()) {
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
}

function addDaysUTC(date, days) {
  return new Date(date.getTime() + days * DAY_MS);
}

function addMonthsUTC(date, months) {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + months;
  const day = date.getUTCDate();
  const lastDayOfTargetMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(day, lastDayOfTargetMonth)));
}

function toISODateUTC(date) {
  return date.toISOString().slice(0, 10);
}

function formatNumber(value, decimals = 1) {
  return value.toLocaleString('pt-BR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
}

function formatDateLong(date) {
  return date.toLocaleDateString('pt-BR', {
    timeZone: 'UTC',
    day: '2-digit',
    month: 'long',
    year: 'numeric'
  });
}

function formatDateShort(date) {
  return date.toLocaleDateString('pt-BR', {
    timeZone: 'UTC',
    day: '2-digit',
    month: '2-digit',
    year: '2-digit'
  });
}

/**
 * Calcula TMB pela equação de Mifflin–St Jeor (1990).
 */
function calculateRMR({ sex, weightKg, heightCm, age }) {
  const sexOffset = sex === 'm' ? 5 : -161;
  return 10 * weightKg + 6.25 * heightCm - 5 * age + sexOffset;
}

/**
 * Calcula peso projetado após `days` dias no ritmo composto de 1% por semana.
 */
function projectWeight(initialWeightKg, days, weeklyRate = CONFIG.WEEKLY_LOSS_RATE) {
  return initialWeightKg * Math.pow(1 - weeklyRate, days / 7);
}

/**
 * Resolve o período escolhido (por duração ou por data final) em data final e número de dias.
 */
function resolvePeriod({ mode, amount, unit, endDateISO, today = getTodayUTC() }) {
  if (mode === 'date') {
    if (!endDateISO || !/^\d{4}-\d{2}-\d{2}$/.test(endDateISO)) {
      throw new Error('Escolha uma data final válida.');
    }
    const endDate = new Date(`${endDateISO}T00:00:00Z`);
    const days = Math.round((endDate.getTime() - today.getTime()) / DAY_MS);
    if (!Number.isFinite(days) || days < 1 || days > CONFIG.MAX_DAYS) {
      throw new Error(`Escolha uma data futura de até ${CONFIG.MAX_DAYS} dias (2 anos).`);
    }
    return { startDate: today, endDate, days };
  }

  const maxByUnit = {
    days: CONFIG.MAX_DAYS,
    weeks: CONFIG.MAX_WEEKS,
    months: CONFIG.MAX_MONTHS
  };
  const maxAllowed = maxByUnit[unit];
  if (!maxAllowed) {
    throw new Error('Unidade de tempo inválida.');
  }
  const n = Number(amount);
  if (!Number.isInteger(n) || n < 1 || n > maxAllowed) {
    const unitName = unit === 'days' ? 'dias' : unit === 'weeks' ? 'semanas' : 'meses';
    throw new Error(`Informe uma quantidade inteira entre 1 e ${maxAllowed} ${unitName}.`);
  }

  const endDate =
    unit === 'months'
      ? addMonthsUTC(today, n)
      : addDaysUTC(today, n * (unit === 'weeks' ? 7 : 1));

  const days = Math.round((endDate.getTime() - today.getTime()) / DAY_MS);
  return { startDate: today, endDate, days };
}

/**
 * Executa todos os cálculos de gasto energético e estimativa de perda de peso.
 */
function calculateEstimate(params) {
  const { sex, age, weightKg, heightCm, activityFactor, days, startDate, endDate } = params;

  const rmr = calculateRMR({ sex, weightKg, heightCm, age });
  const tdee = rmr * activityFactor;

  const projectedWeightKg = projectWeight(weightKg, days);
  const lossKg = weightKg - projectedWeightKg;
  const lossPercent = (lossKg / weightKg) * 100;

  const firstWeekLossKg = weightKg * CONFIG.WEEKLY_LOSS_RATE;
  const firstWeekDailyDeficit = (firstWeekLossKg * CONFIG.KCAL_PER_KG) / 7;

  const totalDeficitKcal = lossKg * CONFIG.KCAL_PER_KG;
  const avgDailyDeficit = totalDeficitKcal / days;
  const rawIntakeKcal = tdee - avgDailyDeficit;
  const estimatedIntakeKcal = Math.max(0, rawIntakeKcal);
  const isBelowMinDiet = rawIntakeKcal < CONFIG.MIN_SAFE_DIET_KCAL;

  const heightM = heightCm / 100;
  const initialBmi = weightKg / (heightM * heightM);
  const finalBmi = projectedWeightKg / (heightM * heightM);

  const minRecommendedIntake = sex === 'm' ? 1500 : 1200;
  const isAggressiveDeficit =
    avgDailyDeficit > 1000 ||
    rawIntakeKcal < rmr ||
    rawIntakeKcal < minRecommendedIntake;

  const isLowFinalBmi = finalBmi < 18.5;

  return {
    sex,
    age,
    weightKg,
    heightCm,
    activityFactor,
    days,
    weeksExact: days / 7,
    startDate,
    endDate,
    rmr,
    tdee,
    projectedWeightKg,
    lossKg,
    lossPercent,
    firstWeekLossKg,
    firstWeekDailyDeficit,
    totalDeficitKcal,
    avgDailyDeficit,
    rawIntakeKcal,
    estimatedIntakeKcal,
    isBelowMinDiet,
    initialBmi,
    finalBmi,
    isAggressiveDeficit,
    isLowFinalBmi
  };
}

/**
 * Gera marcos de evolução para exibição em tabela.
 */
function buildMilestones(weightKg, startDate, days) {
  const stepDays = days <= 84 ? 7 : days <= 240 ? 14 : 30;
  const rows = [];
  let index = 1;

  for (let d = stepDays; d < days; d += stepDays) {
    const w = projectWeight(weightKg, d);
    const label =
      stepDays === 7
        ? `Semana ${index}`
        : stepDays === 14
          ? `${d} dias`
          : `Mês ${index}`;
    rows.push({
      label,
      day: d,
      date: addDaysUTC(startDate, d),
      weightKg: w,
      lossKg: weightKg - w
    });
    index += 1;
  }

  const finalW = projectWeight(weightKg, days);
  rows.push({
    label: 'Meta final',
    day: days,
    date: addDaysUTC(startDate, days),
    weightKg: finalW,
    lossKg: weightKg - finalW
  });

  return rows;
}

/**
 * Monta URL do WhatsApp com mensagem contextualizada.
 */
function buildWhatsAppURL(result, whatsappNumber = CONFIG.WHATSAPP_NUMBER) {
  const weeksLabel = formatNumber(result.weeksExact, result.days % 7 === 0 ? 0 : 1);
  const intro = result.isBelowMinDiet
    ? 'Olá! Usei a calculadora da Garcia Nutrição e vi que preciso de auxílio profissional para perder peso de forma mais saudável.'
    : 'Olá! Usei a calculadora da Garcia Nutrição e quero ajuda para chegar nessa meta.';

  const message =
    `${intro}\n\n` +
    `• Peso atual: ${formatNumber(result.weightKg, 1)} kg\n` +
    `• Peso estimado: ${formatNumber(result.projectedWeightKg, 1)} kg (−${formatNumber(result.lossKg, 1)} kg)\n` +
    `• Prazo simulado: ${result.days} dias (${weeksLabel} sem, até ${formatDateShort(result.endDate)})\n` +
    `• Gasto energético estimado: ${formatNumber(result.tdee, 0)} kcal/dia\n\n` +
    `Como funciona o acompanhamento na consultoria?`;

  return `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(message)}`;
}

// Inicialização da interface apenas no navegador
if (typeof document !== 'undefined') {
  const $ = (id) => document.getElementById(id);

  const state = {
    sex: 'f',
    mode: 'duration',
    selectedFactor: null,
    lastResult: null
  };

  function updateActivitySelection(factorValue) {
    const level = CONFIG.ACTIVITY_LEVELS.find((x) => x.factor === Number(factorValue));
    const hint = $('activityHint');
    state.selectedFactor = level ? level.factor : null;

    if (level) {
      hint.textContent = level.description;
      hint.classList.add('is-active');
    } else {
      hint.textContent = 'Considere: treino • cardio • tipo de trabalho • passos/dia';
      hint.classList.remove('is-active');
    }

    document.querySelectorAll('.activity-guide-btn').forEach((btn) => {
      btn.classList.toggle('is-selected', level && Number(btn.dataset.factor) === level.factor);
    });
    hideError();
  }

  function renderActivityOptions() {
    const select = $('activitySelect');
    const guideList = $('activityGuideList');
    if (guideList) guideList.replaceChildren();

    // Mantém apenas o placeholder inicial no <select>
    while (select.options.length > 1) {
      select.remove(1);
    }

    CONFIG.ACTIVITY_LEVELS.forEach((level) => {
      const factorLabel = level.factor.toFixed(1).replace('.', ',');

      const opt = document.createElement('option');
      opt.value = String(level.factor);
      opt.textContent = `${factorLabel} — ${level.label}`;
      select.append(opt);

      if (guideList) {
        const li = document.createElement('li');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'activity-guide-btn';
        btn.dataset.factor = String(level.factor);

        const title = document.createElement('span');
        title.className = 'activity-guide-title';
        title.textContent = `${factorLabel} — ${level.label}`;

        const keys = document.createElement('span');
        keys.className = 'activity-guide-keys';
        keys.textContent = level.description;

        btn.append(title, keys);
        btn.addEventListener('click', () => {
          select.value = String(level.factor);
          updateActivitySelection(level.factor);
          const guide = $('activityGuide');
          if (guide) guide.open = false;
        });

        li.append(btn);
        guideList.append(li);
      }
    });

    select.addEventListener('change', () => {
      updateActivitySelection(select.value);
    });
  }

  function initDates() {
    const today = getTodayUTC();
    const minDate = addDaysUTC(today, 1);
    const maxDate = addDaysUTC(today, CONFIG.MAX_DAYS);
    const defaultDate = addDaysUTC(today, 56);

    const endDateInput = $('endDate');
    endDateInput.min = toISODateUTC(minDate);
    endDateInput.max = toISODateUTC(maxDate);
    if (!endDateInput.value) {
      endDateInput.value = toISODateUTC(defaultDate);
    }
  }

  function updateUnitBounds() {
    const unit = $('unit').value;
    const amountInput = $('amount');
    const maxMap = {
      days: CONFIG.MAX_DAYS,
      weeks: CONFIG.MAX_WEEKS,
      months: CONFIG.MAX_MONTHS
    };
    const max = maxMap[unit];
    amountInput.max = String(max);
    if (Number(amountInput.value) > max) {
      amountInput.value = String(max);
    }
  }

  function syncActiveChip() {
    const amount = Number($('amount').value);
    const unit = $('unit').value;
    document.querySelectorAll('.chip').forEach((chip) => {
      const matches = Number(chip.dataset.amount) === amount && chip.dataset.unit === unit;
      chip.classList.toggle('is-active', matches);
    });
  }

  function updatePeriodPreview() {
    const preview = $('periodPreview');
    try {
      const period = resolvePeriod({
        mode: state.mode,
        amount: $('amount').value,
        unit: $('unit').value,
        endDateISO: $('endDate').value
      });
      const weeks = period.days / 7;
      const weeksStr = formatNumber(weeks, period.days % 7 === 0 ? 0 : 1);
      preview.textContent = `Até ${formatDateLong(period.endDate)} · ${period.days} dias (${weeksStr} sem)`;
    } catch (err) {
      preview.textContent = err.message;
    }
  }

  function setSex(sex) {
    state.sex = sex;
    document.querySelectorAll('[data-sex]').forEach((btn) => {
      btn.setAttribute('aria-checked', String(btn.dataset.sex === sex));
    });
  }

  function setMode(mode) {
    state.mode = mode;
    const isDuration = mode === 'duration';

    $('modeDurationBtn').setAttribute('aria-selected', String(isDuration));
    $('modeDateBtn').setAttribute('aria-selected', String(!isDuration));

    $('durationPanel').hidden = !isDuration;
    $('datePanel').hidden = isDuration;

    $('amount').disabled = !isDuration;
    $('unit').disabled = !isDuration;
    $('endDate').disabled = isDuration;
    $('endDate').required = !isDuration;

    updatePeriodPreview();
    hideError();
  }

  function showError(msg) {
    const el = $('formError');
    el.textContent = msg;
    el.hidden = false;
  }

  function hideError() {
    $('formError').hidden = true;
  }

  function drawChart(result) {
    const svg = $('weightChart');
    if (!svg) return;
    const NS = 'http://www.w3.org/2000/svg';
    svg.replaceChildren();

    const { weightKg, projectedWeightKg, days, endDate } = result;
    const x0 = 52;
    const x1 = 382;
    const y0 = 18;
    const y1 = 148;

    const span = Math.max(weightKg - projectedWeightKg, 0.8);
    const minY = Math.max(0, projectedWeightKg - span * 0.16);
    const maxY = weightKg + span * 0.16;

    const xScale = (d) => x0 + ((x1 - x0) * d) / days;
    const yScale = (w) => y1 - ((w - minY) / (maxY - minY)) * (y1 - y0);

    function el(tag, attrs, text) {
      const node = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) {
        node.setAttribute(k, String(v));
      }
      if (text !== undefined) node.textContent = text;
      svg.append(node);
      return node;
    }

    const defs = el('defs', {});
    const grad = document.createElementNS(NS, 'linearGradient');
    grad.setAttribute('id', 'chartAreaGrad');
    grad.setAttribute('x1', '0');
    grad.setAttribute('y1', '0');
    grad.setAttribute('x2', '0');
    grad.setAttribute('y2', '1');

    const stop1 = document.createElementNS(NS, 'stop');
    stop1.setAttribute('offset', '0%');
    stop1.setAttribute('stop-color', '#135DFC');
    stop1.setAttribute('stop-opacity', '0.22');

    const stop2 = document.createElementNS(NS, 'stop');
    stop2.setAttribute('offset', '100%');
    stop2.setAttribute('stop-color', '#135DFC');
    stop2.setAttribute('stop-opacity', '0.01');

    grad.append(stop1, stop2);
    defs.append(grad);

    // Linhas de grade horizontais
    for (let i = 0; i <= 3; i += 1) {
      const value = maxY - ((maxY - minY) * i) / 3;
      const y = yScale(value);
      el('line', {
        x1: x0,
        x2: x1,
        y1: y,
        y2: y,
        stroke: '#E2E8F0',
        'stroke-dasharray': '4 4'
      });
      el(
        'text',
        {
          x: x0 - 8,
          y: y + 4,
          'text-anchor': 'end',
          fill: '#64748B',
          'font-size': 11,
          'font-weight': 600
        },
        `${formatNumber(value, 1)} kg`
      );
    }

    const steps = Math.min(days, 60);
    const pts = [];
    for (let i = 0; i <= steps; i += 1) {
      const d = (days * i) / steps;
      const w = projectWeight(weightKg, d);
      pts.push(`${xScale(d).toFixed(1)},${yScale(w).toFixed(1)}`);
    }

    const polylinePoints = pts.join(' ');
    el('polygon', {
      points: `${x0},${y1} ${polylinePoints} ${x1},${y1}`,
      fill: 'url(#chartAreaGrad)'
    });

    el('polyline', {
      points: polylinePoints,
      fill: 'none',
      stroke: '#135DFC',
      'stroke-width': 3.2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round'
    });

    // Pontos inicial e final
    [
      { d: 0, w: weightKg },
      { d: days, w: projectedWeightKg }
    ].forEach((pt) => {
      el('circle', {
        cx: xScale(pt.d),
        cy: yScale(pt.w),
        r: 5,
        fill: '#135DFC',
        stroke: '#FFFFFF',
        'stroke-width': 2
      });
    });

    el(
      'text',
      { x: x0, y: 174, fill: '#475569', 'font-size': 11.5, 'font-weight': 600 },
      `Hoje (${formatNumber(weightKg, 1)} kg)`
    );
    el(
      'text',
      { x: x1, y: 174, 'text-anchor': 'end', fill: '#0B162C', 'font-size': 11.5, 'font-weight': 700 },
      `${formatDateShort(endDate)} (${formatNumber(projectedWeightKg, 1)} kg)`
    );

    svg.setAttribute(
      'aria-label',
      `Gráfico de evolução estimada de ${formatNumber(weightKg, 1)} kg até ${formatNumber(projectedWeightKg, 1)} kg em ${days} dias`
    );
  }

  function renderMilestones(result) {
    const tbody = $('milestonesBody');
    if (!tbody) return;
    tbody.replaceChildren();
    const rows = buildMilestones(result.weightKg, result.startDate, result.days);

    rows.forEach((row) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${row.label}</td>
        <td>${formatDateShort(row.date)}</td>
        <td>${formatNumber(row.weightKg, 1)} kg</td>
        <td>−${formatNumber(row.lossKg, 1)} kg</td>
      `;
      tbody.append(tr);
    });
  }

  function renderResult(result) {
    state.lastResult = result;

    $('emptyState').hidden = true;
    $('resultsState').hidden = false;

    const weeksStr = formatNumber(result.weeksExact, result.days % 7 === 0 ? 0 : 1);

    $('projectedWeight').textContent = `${formatNumber(result.projectedWeightKg, 1)} kg`;
    $('lossBadge').textContent = `−${formatNumber(result.lossKg, 1)} kg · −${formatNumber(result.lossPercent, 1)}%`;
    $('weightCompare').textContent = `De ${formatNumber(result.weightKg, 1)} kg → ${formatNumber(result.projectedWeightKg, 1)} kg`;
    $('endSummary').textContent = `Até ${formatDateLong(result.endDate)} · ${result.days} dias (${weeksStr} sem)`;

    $('tdeeValue').textContent = `${formatNumber(result.tdee, 0)} kcal`;
    $('rmrValue').textContent = `${formatNumber(result.rmr, 0)} kcal`;

    const deficitCard = $('deficitCard');
    const intakeCard = $('intakeCard');
    const firstWeekNote = $('firstWeekNote');
    const aggressiveAlert = $('aggressiveAlert');

    if (result.isBelowMinDiet) {
      // Abaixo de 1.400 kcal: não exibe quantas calorias deu na dieta nem déficit
      if (deficitCard) deficitCard.hidden = true;
      if (intakeCard) intakeCard.hidden = true;
      if (firstWeekNote) {
        firstWeekNote.hidden = true;
        firstWeekNote.textContent = '';
      }
      $('deficitValue').textContent = '';
      $('intakeValue').textContent = '';

      aggressiveAlert.className = 'alert-box alert-danger';
      aggressiveAlert.innerHTML =
        '<strong>Essa perda de peso não é recomendada.</strong> ' +
        'Para perder peso de forma mais saudável e segura, você precisa de auxílio profissional para ajustar o ritmo e a estratégia alimentar à sua rotina.';
      aggressiveAlert.hidden = false;
    } else {
      if (deficitCard) deficitCard.hidden = false;
      if (intakeCard) intakeCard.hidden = false;
      $('deficitValue').textContent = `−${formatNumber(result.avgDailyDeficit, 0)} kcal`;
      $('deficitHint').textContent = `kcal/dia em média · total ${formatNumber(result.totalDeficitKcal, 0)} kcal`;
      $('intakeValue').textContent = `${formatNumber(result.estimatedIntakeKcal, 0)} kcal`;

      if (firstWeekNote) {
        firstWeekNote.hidden = false;
        firstWeekNote.textContent =
          `No ritmo de 1%/semana, na 1ª semana a estimativa é perder ${formatNumber(result.firstWeekLossKg, 1)} kg ` +
          `(déficit médio de ${formatNumber(result.firstWeekDailyDeficit, 0)} kcal/dia).`;
      }

      aggressiveAlert.className = 'alert-box alert-warn';
      if (result.isAggressiveDeficit) {
        aggressiveAlert.textContent =
          'Atenção: para esse perfil, manter 1% por semana exige um déficit calórico elevado em relação ao seu gasto estimado. ' +
          'Na prática, o ritmo ideal deve ser ajustado individualmente na consultoria para preservar massa magra e aderência.';
        aggressiveAlert.hidden = false;
      } else {
        aggressiveAlert.hidden = true;
      }
    }

    const bmiAlert = $('bmiAlert');
    if (result.isLowFinalBmi) {
      bmiAlert.textContent =
        `Nota: o peso final simulado (${formatNumber(result.projectedWeightKg, 1)} kg) resulta em IMC estimado de ` +
        `${formatNumber(result.finalBmi, 1)} kg/m², abaixo da faixa padrão de 18,5. Avalie sua composição corporal com um profissional.`;
      bmiAlert.hidden = false;
    } else {
      bmiAlert.hidden = true;
    }

    drawChart(result);
    renderMilestones(result);

    $('whatsappBtn').href = buildWhatsAppURL(result);
    const copyFeedback = $('copyFeedback');
    if (copyFeedback) copyFeedback.textContent = '';

    $('resultTitle').focus({ preventScroll: true });
    if (window.matchMedia('(max-width: 959px)').matches) {
      $('resultCard').scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        block: 'start'
      });
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    hideError();

    try {
      const age = Number($('age').value);
      const weightKg = parseDecimalInput($('weight').value);
      const heightCm = parseDecimalInput($('height').value);

      if (!Number.isInteger(age) || age < 15 || age > 90) {
        throw new Error('Informe uma idade válida entre 15 e 90 anos.');
      }
      if (!Number.isFinite(weightKg) || weightKg < 35 || weightKg > 300) {
        throw new Error('Informe um peso válido entre 35 kg e 300 kg (ex: 85 ou 85,5).');
      }
      if (!Number.isFinite(heightCm) || heightCm < 120 || heightCm > 230) {
        throw new Error('Informe uma altura válida entre 120 cm e 230 cm (ex: 175).');
      }
      if (!state.selectedFactor) {
        throw new Error('Escolha um fator de atividade física de acordo com a sua rotina.');
      }

      const period = resolvePeriod({
        mode: state.mode,
        amount: $('amount').value,
        unit: $('unit').value,
        endDateISO: $('endDate').value
      });

      const result = calculateEstimate({
        sex: state.sex,
        age,
        weightKg,
        heightCm,
        activityFactor: state.selectedFactor,
        days: period.days,
        startDate: period.startDate,
        endDate: period.endDate
      });

      renderResult(result);
    } catch (err) {
      showError(err.message);
    }
  }

  async function copySummary() {
    if (!state.lastResult) return;
    const r = state.lastResult;
    const weeksStr = formatNumber(r.weeksExact, r.days % 7 === 0 ? 0 : 1);
    const text =
      `Estimativa Garcia Nutrição (1%/semana · 7.700 kcal/kg)\n` +
      `• Peso atual: ${formatNumber(r.weightKg, 1)} kg\n` +
      `• Peso estimado em ${r.days} dias (${weeksStr} sem): ${formatNumber(r.projectedWeightKg, 1)} kg (−${formatNumber(r.lossKg, 1)} kg / −${formatNumber(r.lossPercent, 1)}%)\n` +
      `• TMB: ${formatNumber(r.rmr, 0)} kcal/dia | GET: ${formatNumber(r.tdee, 0)} kcal/dia\n` +
      `• Déficit médio estimado: ${formatNumber(r.avgDailyDeficit, 0)} kcal/dia | Consumo estimado: ${formatNumber(r.estimatedIntakeKcal, 0)} kcal/dia`;

    try {
      await navigator.clipboard.writeText(text);
      $('copyFeedback').textContent = 'Resumo copiado!';
    } catch {
      $('copyFeedback').textContent = 'Não foi possível copiar automaticamente.';
    }
  }

  // Bootstrap da página
  renderActivityOptions();
  initDates();
  updateUnitBounds();
  syncActiveChip();
  updatePeriodPreview();

  document.querySelectorAll('[data-sex]').forEach((btn) => {
    btn.addEventListener('click', () => setSex(btn.dataset.sex));
  });

  $('modeDurationBtn').addEventListener('click', () => setMode('duration'));
  $('modeDateBtn').addEventListener('click', () => setMode('date'));

  $('unit').addEventListener('change', () => {
    updateUnitBounds();
    syncActiveChip();
    updatePeriodPreview();
  });

  $('amount').addEventListener('input', () => {
    syncActiveChip();
    updatePeriodPreview();
  });

  $('endDate').addEventListener('change', updatePeriodPreview);

  document.querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      if (state.mode !== 'duration') setMode('duration');
      $('unit').value = chip.dataset.unit;
      updateUnitBounds();
      $('amount').value = chip.dataset.amount;
      syncActiveChip();
      updatePeriodPreview();
    });
  });

  $('calcForm').addEventListener('submit', handleSubmit);
  const copySummaryBtn = $('copySummaryBtn');
  if (copySummaryBtn) copySummaryBtn.addEventListener('click', copySummary);
}

// Exporta funções puras para testes automatizados em Node.js
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    CONFIG,
    parseDecimalInput,
    getTodayUTC,
    addDaysUTC,
    addMonthsUTC,
    calculateRMR,
    projectWeight,
    resolvePeriod,
    calculateEstimate,
    buildMilestones,
    buildWhatsAppURL
  };
}
