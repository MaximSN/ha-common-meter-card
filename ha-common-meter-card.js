const CARD_DEFAULTS = {
  secondary_info: "last-changed",
  show_battery_signal_values: false
};

function esc(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, function (char) {
    return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char];
  });
}

function numberValue(hass, entityId) {
  if (!entityId || !hass || !hass.states || !hass.states[entityId]) return null;
  const state = hass.states[entityId].state;
  if (state === "unknown" || state === "unavailable" || state === "") return null;
  const value = Number(state);
  return Number.isFinite(value) ? value : null;
}

function formatNumber(value) {
  return value == null ? "—" : new Intl.NumberFormat("ru-RU", {maximumFractionDigits: 3}).format(value);
}

function roundValue(value) {
  return Number(Number(value).toFixed(6));
}

function sameValue(a, b) {
  if (a === b) return true;
  if (a == null || b == null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const aKeys = Object.keys(a).sort();
  const bKeys = Object.keys(b).sort();
  if (aKeys.length !== bKeys.length) return false;
  for (let i = 0; i < aKeys.length; i++) {
    if (aKeys[i] !== bKeys[i] || !sameValue(a[aKeys[i]], b[bKeys[i]])) return false;
  }
  return true;
}

function normalizeConfig(config) {
  const result = Object.assign({}, config || {});
  if (!Object.prototype.hasOwnProperty.call(result, "secondary_info")) result.secondary_info = CARD_DEFAULTS.secondary_info;
  if (!Object.prototype.hasOwnProperty.call(result, "show_battery_signal_values")) result.show_battery_signal_values = CARD_DEFAULTS.show_battery_signal_values;
  if (!Array.isArray(result.channels)) result.channels = [];
  result.channels = result.channels.map(function (channel, index) {
    const normalized = Object.assign({id: "channel-" + index, coefficient: 1}, channel || {});
    if (normalized.coefficient === undefined || normalized.coefficient === null || normalized.coefficient === "") normalized.coefficient = 1;
    return normalized;
  });
  return result;
}

function colorValue(value, fallback) {
  if (Array.isArray(value) && value.length >= 3) {
    return "rgb(" + value.slice(0, 3).map(Number).join(",") + ")";
  }
  return typeof value === "string" && value ? value : fallback;
}

function entityAttributes(hass, entityId) {
  return hass && hass.states && hass.states[entityId] ? hass.states[entityId].attributes || {} : {};
}

class CommonMeterCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({mode: "open"});
    this._config = null;
    this._hass = null;
    this._dialog = false;
    this._busy = false;
  }

  static getConfigElement() {
    return document.createElement("ha-common-meter-card-editor");
  }

  static getStubConfig() {
    return {channels: []};
  }

  setConfig(config) {
    if (!config) throw new Error("Не задана конфигурация карточки");
    this._config = normalizeConfig(config);
    this._render();
  }

  set hass(value) {
    this._hass = value;
    this._render();
  }

  get hass() {
    return this._hass;
  }

  getCardSize() {
    return Math.max(2, (this._config && this._config.channels ? this._config.channels.length : 0) * 2 + 1);
  }

  _channel(channel, index) {
    const sensor = channel.sensor || "";
    const numberEntity = channel.number || "";
    const correctionEntity = channel.correction || "";
    const initialValueEntity = channel.initial_value || "";
    const value = numberValue(this._hass, sensor);
    const correction = correctionEntity ? numberValue(this._hass, correctionEntity) : null;
    const nativeValue = numberValue(this._hass, numberEntity);
    const initialValue = initialValueEntity ? numberValue(this._hass, initialValueEntity) : 0;
    const configuredCoefficient = channel.coefficient === undefined || channel.coefficient === null || channel.coefficient === ""
      ? 1
      : Number(channel.coefficient);
    const validCoefficient = Number.isFinite(configuredCoefficient) && configuredCoefficient > 0
      ? configuredCoefficient
      : null;
    const correctionAttributes = entityAttributes(this._hass, correctionEntity);
    let correctionMin = Number(correctionAttributes.min);
    let correctionMax = Number(correctionAttributes.max);
    let correctionStep = Number(correctionAttributes.step);
    if (!Number.isFinite(correctionMin)) correctionMin = 0;
    if (!Number.isFinite(correctionMax)) correctionMax = Number.MAX_SAFE_INTEGER;
    if (!Number.isFinite(correctionStep) || correctionStep <= 0) correctionStep = 1;
    const sensorState = this._hass && this._hass.states ? this._hass.states[sensor] : null;
    return {
      id: channel.id || "channel-" + index,
      name: channel.name || "",
      meter: channel.meter || "",
      icon: channel.icon || "mdi:water",
      color: colorValue(channel.color, "var(--primary-color)"),
      sensor: sensor,
      numberEntity: numberEntity,
      correctionEntity: correctionEntity,
      initialValueEntity: initialValueEntity,
      initialValue: initialValue,
      allowDeviceCorrection: channel.allow_device_correction === true,
      value: value,
      correction: correction,
      correctionMin: correctionMin,
      correctionMax: correctionMax,
      correctionStep: correctionStep,
      nativeValue: nativeValue,
      coefficient: validCoefficient,
      displayCorrection: validCoefficient == null || correction == null ? null : correction * validCoefficient,
      newValue: value,
      currentValue: nativeValue == null || initialValue == null || validCoefficient == null ? null : (initialValue + nativeValue) * validCoefficient,
      writeValue: nativeValue == null || correction == null ? null : roundValue(nativeValue + correction),
      unit: sensorState && sensorState.attributes ? sensorState.attributes.unit_of_measurement || "" : "",
      lastChanged: sensorState ? sensorState.last_changed || "" : "",
      lastUpdated: sensorState ? sensorState.last_updated || "" : ""
    };
  }

  _canWriteChannel(channel) {
    return channel.allowDeviceCorrection &&
      !!channel.sensor &&
      !!channel.numberEntity &&
      !!channel.correctionEntity &&
      channel.value != null &&
      channel.correction != null &&
      channel.writeValue != null;
  }

  _render() {
    if (!this.shadowRoot || !this._config || !this._hass) return;
    const config = this._config;
    const channels = config.channels.map(this._channel.bind(this)).filter(function (channel) {
      return !!(channel.name || channel.meter || channel.sensor || channel.numberEntity || channel.correctionEntity || channel.initialValueEntity);
    });
    const battery = numberValue(this._hass, config.battery_sensor);
    const signal = numberValue(this._hass, config.signal_sensor);
    const showNumbers = config.show_battery_signal_values === true;
    let indicators = "";
    if (config.battery_sensor) indicators += this._renderIndicator("battery", battery, showNumbers, config.battery_sensor);
    if (config.signal_sensor) indicators += this._renderIndicator("signal", signal, showNumbers, config.signal_sensor);
    const canWrite = channels.some(this._canWriteChannel.bind(this));
    const canOpenDialog = channels.some(function (channel) { return !!channel.correctionEntity; });
    const title = config.name || "";
    const html = '<style>' +
      ':host{display:block;color:var(--primary-text-color)}ha-card{padding:16px;overflow:hidden}' +
      '.head{display:flex;align-items:center;gap:10px;min-height:30px}.room{font-size:16px;font-weight:600;flex:1;min-width:0;overflow-wrap:anywhere}' +
      '.device{display:flex;gap:10px;color:var(--secondary-text-color);font-size:12px;align-items:center}.info{display:flex;align-items:center;gap:4px}.indicator{width:22px;height:22px;display:inline-flex;align-items:center;justify-content:center}.indicator svg{width:22px;height:22px;display:block}' +
      '.settings{border:0;background:transparent;color:var(--primary-color);cursor:pointer;padding:4px}.settings ha-icon{--mdc-icon-size:22px}.settings:disabled{opacity:.35;cursor:default}' +
      '.meters{display:flex;flex-direction:column;gap:10px;margin-top:14px}.meter-block{min-width:0}.meter{display:flex;align-items:center;gap:7px;min-height:32px;white-space:nowrap}.channel-icon{width:22px;flex:0 0 22px;display:flex;align-items:center;justify-content:center}.channel-icon ha-icon{--mdc-icon-size:21px}.label{font-weight:400;font-size:16px;min-width:0;overflow:hidden;text-overflow:ellipsis}.meter-no{font-size:16px;font-weight:400;color:var(--secondary-text-color)}.clickable{cursor:pointer}' +
      '.reading{display:flex;align-items:baseline;gap:4px;min-width:0;margin-left:auto}.value{font-size:16px;font-weight:400;text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}.unit{font-size:11px;color:var(--secondary-text-color)}.secondary{font-size:10px;color:var(--secondary-text-color);margin-top:1px}.secondary ha-relative-time{font-size:inherit}' +
      '.backdrop{position:fixed;inset:0;z-index:1000;background:rgba(0,0,0,.48);display:flex;align-items:center;justify-content:center;padding:16px}' +
      '.dialog{width:min(560px,100%);max-height:90vh;overflow:auto;background:var(--card-background-color,var(--primary-background-color));color:var(--primary-text-color);border-radius:14px;padding:20px;box-shadow:0 8px 32px rgba(0,0,0,.28)}' +
      '.dialog h2{margin:0 0 8px;font-size:18px}.note{color:var(--secondary-text-color);font-size:13px;margin-bottom:16px}' +
      'table{width:100%;border-collapse:collapse;font-size:13px}th,td{padding:9px 6px;border-bottom:1px solid var(--divider-color);text-align:right;font-variant-numeric:tabular-nums}th:first-child,td:first-child{text-align:left}th{color:var(--secondary-text-color);font-weight:500}' +
      '.dialog-adjustment{display:flex;align-items:center;justify-content:flex-end;gap:7px;white-space:nowrap}.correction{font-size:13px;font-weight:400;white-space:nowrap}.buttons{display:flex;gap:3px;flex:0 0 auto}.buttons button{width:25px;height:25px;border:1px solid var(--divider-color);border-radius:6px;background:var(--secondary-background-color);color:var(--primary-text-color);font-size:17px;cursor:pointer;padding:0;line-height:1}' +
      'button:disabled{opacity:.4;cursor:default}.actions{display:flex;justify-content:flex-end;gap:10px;margin-top:18px}.actions button{border:0;border-radius:8px;padding:9px 16px;cursor:pointer;font:inherit}.cancel{background:var(--secondary-background-color);color:var(--primary-text-color)}.confirm{background:var(--primary-color);color:var(--text-primary-color,#fff)}' +
      '@media(max-width:480px){ha-card{padding:12px}.head{gap:7px}.device{gap:6px}.meter{gap:5px}.label,.meter-no,.value{font-size:14px}.correction{font-size:12px}.buttons button{width:23px;height:23px}th,td{padding:7px 3px;font-size:11px}}' +
      '</style><ha-card><div class="head"><div class="room">' + esc(title) + '</div><div class="device">' + indicators + '</div>' +
      '<button class="settings" title="Корректировки показаний" aria-label="Корректировки показаний" ' + (!canOpenDialog || this._busy ? "disabled" : "") + '><ha-icon icon="mdi:cog"></ha-icon></button></div>' +
      '<div class="meters">' + channels.map(this._renderChannel.bind(this)).join("") + '</div></ha-card>' +
      (this._dialog ? this._renderDialog(channels) : "");
    this.shadowRoot.innerHTML = html;
    const self = this;
    const settingsButton = this.shadowRoot.querySelector(".settings");
    if (settingsButton) settingsButton.addEventListener("click", function () {
      if (!settingsButton.disabled) {
        self._dialog = true;
        self._render();
      }
    });
    this.shadowRoot.querySelectorAll("[data-adjust]").forEach(function (button) {
      button.addEventListener("click", function () {
        self._adjust(button.dataset.entity, Number(button.dataset.delta));
      });
    });
    this.shadowRoot.querySelectorAll("[data-more-info]").forEach(function (element) {
      element.addEventListener("click", function () {
        self._showMoreInfo(element.dataset.moreInfo);
      });
    });
    const cancelButton = this.shadowRoot.querySelector(".cancel");
    if (cancelButton) cancelButton.addEventListener("click", function () {
      if (!self._busy) {
        self._dialog = false;
        self._render();
      }
    });
    const confirmButton = this.shadowRoot.querySelector(".confirm");
    if (confirmButton) confirmButton.addEventListener("click", function () {
      self._confirm();
    });
    this.shadowRoot.querySelectorAll("ha-relative-time").forEach(function (element) {
      element.hass = self._hass;
      element.datetime = new Date(element.getAttribute("datetime"));
    });
  }

  _showMoreInfo(entityId) {
    if (!entityId) return;
    this.dispatchEvent(new CustomEvent("hass-more-info", {
      detail: {entityId: entityId},
      bubbles: true,
      composed: true
    }));
  }

  _renderIndicator(type, value, showNumber, entityId) {
    let color;
    let level;
    if (type === "battery") {
      color = value == null ? "var(--secondary-text-color)" : value > 70 ? "#43a047" : value >= 30 ? "#f9a825" : "#e53935";
      level = value == null ? 0 : value > 70 ? 3 : value >= 30 ? 2 : 1;
    } else {
      color = value == null ? "var(--secondary-text-color)" : value > 120 ? "#43a047" : value >= 60 ? "#f9a825" : "#e53935";
      level = value == null ? 0 : value > 120 ? 4 : value >= 60 ? 2 : 1;
    }
    const svg = type === "battery"
      ? '<svg viewBox="0 0 26 18" aria-label="Батарея"><path d="M3 3h18v12H3z M22 7h2v4h-2" fill="none" stroke="' + color + '" stroke-width="1.8" stroke-linejoin="round"/>' +
        [0, 1, 2].map(function (i) {
          return '<rect x="' + (5 + i * 5) + '" y="5" width="3.5" height="8" rx=".5" fill="' + (i < level ? color : "var(--divider-color)") + '"/>';
        }).join("") + '</svg>'
      : '<svg viewBox="0 0 24 22" aria-label="Сигнал"><path d="M3 19h18" stroke="' + color + '" stroke-width="1.6"/>' +
        [0, 1, 2, 3].map(function (i) {
          const height = 5 + i * 4;
          return '<rect x="' + (3 + i * 5) + '" y="' + (19 - height) + '" width="3.5" height="' + height + '" rx=".5" fill="' + (i < level ? color : "var(--divider-color)") + '"/>';
        }).join("") + '</svg>';
    return '<span class="info clickable" data-more-info="' + esc(entityId) + '" title="Открыть сенсор"><span class="indicator">' + svg + '</span>' +
      (showNumber && value != null ? '<span>' + formatNumber(value) + (type === "battery" ? "%" : " dBm") + '</span>' : "") + '</span>';
  }

  _renderChannel(channel) {
    const icon = '<span class="channel-icon clickable" data-more-info="' + esc(channel.sensor) + '" title="Открыть сенсор"><ha-icon icon="' + esc(channel.icon) + '" style="color:' + esc(channel.color) + '"></ha-icon></span>';
    const secondary = this._renderSecondary(channel);
    return '<div class="meter-block"><div class="meter">' + icon +
      '<span class="label clickable" data-more-info="' + esc(channel.sensor) + '" title="Открыть сенсор">' + esc(channel.name) + '</span>' +
      '<span class="meter-no clickable" data-more-info="' + esc(channel.sensor) + '" title="Открыть сенсор">' + esc(channel.meter) + '</span>' +
      '<span class="reading clickable" data-more-info="' + esc(channel.sensor) + '" title="Открыть сенсор"><span class="value">' + formatNumber(channel.value) + '</span>' +
      (channel.unit ? '<span class="unit">' + esc(channel.unit) + '</span>' : "") + '</span></div>' +
      (secondary ? '<div class="secondary">' + secondary + '</div>' : "") + '</div>';
  }

  _renderSecondary(channel) {
    const mode = this._config.secondary_info === undefined ? CARD_DEFAULTS.secondary_info : this._config.secondary_info;
    if (mode === "none") return "";
    if (mode === "entity-id") return esc(channel.sensor);
    const timestamp = mode === "last-updated" ? channel.lastUpdated : channel.lastChanged;
    if (!timestamp) return "—";
    return '<ha-relative-time class="relative-time" datetime="' + esc(timestamp) + '"></ha-relative-time>';
  }

  _renderDialog(channels) {
    const rows = channels.map(function (channel) {
      const unit = channel.unit ? " " + esc(channel.unit) : "";
      const correctionVisible = channel.displayCorrection != null;
      const correctionText = correctionVisible
        ? (channel.displayCorrection > 0 ? "+" : channel.displayCorrection < 0 ? "−" : "") + formatNumber(Math.abs(channel.displayCorrection)) + unit
        : "—";
      const correctionColor = channel.displayCorrection > 0 ? "#43a047" : channel.displayCorrection < 0 ? "#e53935" : "var(--secondary-text-color)";
      const unavailable = !channel.correctionEntity || channel.correction == null || this._busy;
      const minusDisabled = unavailable || channel.correction <= channel.correctionMin ? "disabled" : "";
      const plusDisabled = unavailable || channel.correction >= channel.correctionMax ? "disabled" : "";
      const controls = '<span class="dialog-adjustment"><span class="correction" style="color:' + correctionColor + '">' + correctionText + '</span><span class="buttons">' +
        '<button type="button" data-adjust data-entity="' + esc(channel.correctionEntity) + '" data-delta="-1" aria-label="Уменьшить" ' + minusDisabled + '>−</button>' +
        '<button type="button" data-adjust data-entity="' + esc(channel.correctionEntity) + '" data-delta="1" aria-label="Увеличить" ' + plusDisabled + '>+</button></span></span>';
      return '<tr><td>' + esc(channel.name) + '</td><td>' + formatNumber(channel.newValue) + unit + '</td><td>' + formatNumber(channel.currentValue) + unit + '</td><td>' + controls + '</td></tr>';
    }, this).join("");
    return '<div class="backdrop"><section class="dialog" role="dialog" aria-modal="true" aria-label="Корректировки показаний">' +
      '<h2>Корректировки показаний</h2><div class="note">Для сохранения корректировки в устройстве нажмите одновременно кнопку пробуждения счетчика на счетчике и кнопку сохранить в устройстве на этой форме.</div>' +
      '<table><thead><tr><th></th><th>Новое значение</th><th>Текущее значение</th><th>Корректировка</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '<div class="actions"><button class="cancel" type="button" ' + (this._busy ? "disabled" : "") + '>Сохранить в HA</button>' +
      '<button class="confirm" type="button" ' + (!channels.some(this._canWriteChannel.bind(this)) || this._busy ? "disabled" : "") + '>' + (this._busy ? "Ожидание…" : "Сохранить в устройстве") + '</button></div></section></div>';
  }

  async _adjust(entityId, direction) {
    if (!entityId || this._busy) return;
    const current = numberValue(this._hass, entityId);
    const attributes = entityAttributes(this._hass, entityId);
    let min = Number(attributes.min);
    let max = Number(attributes.max);
    let step = Number(attributes.step);
    if (!Number.isFinite(min)) min = 0;
    if (!Number.isFinite(max)) max = Number.MAX_SAFE_INTEGER;
    if (!Number.isFinite(step) || step <= 0) step = 1;
    if (current == null) {
      alert("Проверьте сущность корректировки и шаг софт-корректировки.");
      return;
    }
    try {
      const target = roundValue(Math.max(min, Math.min(max, current + direction * step)));
      if (target === current) return;
      await this._hass.callService("input_number", "set_value", {entity_id: entityId, value: target});
    } catch (error) {
      alert("Не удалось изменить корректировку: " + (error.message || error));
    }
  }

  async _confirm() {
    if (this._busy) return;
    const channels = this._config.channels.map(this._channel.bind(this)).filter(this._canWriteChannel.bind(this));
    if (!channels.length) {
      alert("Нет каналов, разрешённых для записи и полностью настроенных.");
      return;
    }
    this._busy = true;
    this._render();
    const waiters = [];
    let unsubscribe = null;
    try {
      unsubscribe = await this._hass.connection.subscribeEvents(function (event) {
        const entityId = event && event.data && event.data.entity_id;
        const state = event && event.data && event.data.new_state && event.data.new_state.state;
        const value = Number(state);
        if (!Number.isFinite(value)) return;
        waiters.forEach(function (waiter) {
          if (!waiter.done && waiter.entityId === entityId && Math.abs(value - waiter.target) < 0.000001) {
            waiter.done = true;
            clearTimeout(waiter.timer);
            waiter.resolve(true);
          }
        });
      }, "state_changed");

      const confirmations = channels.map(function (channel) {
        return new Promise(function (resolve) {
          const waiter = {
            entityId: channel.numberEntity,
            target: channel.writeValue,
            resolve: resolve,
            done: false,
            timer: setTimeout(function () {
              if (!waiter.done) {
                waiter.done = true;
                resolve(false);
              }
            }, 20000)
          };
          waiters.push(waiter);
        });
      });

      const calls = await Promise.allSettled(channels.map(function (channel) {
        return this._hass.callService("number", "set_value", {
          entity_id: channel.numberEntity,
          value: channel.writeValue
        });
      }, this));

      calls.forEach(function (result, index) {
        if (result.status !== "fulfilled" && !waiters[index].done) {
          waiters[index].done = true;
          clearTimeout(waiters[index].timer);
          waiters[index].resolve(false);
        }
      });
      const confirmed = await Promise.all(confirmations);
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }

      const resets = await Promise.all(channels.map(async function (channel, index) {
        if (!confirmed[index] || calls[index].status !== "fulfilled") return false;
        try {
          await this._hass.callService("input_number", "set_value", {
            entity_id: channel.correctionEntity,
            value: 0
          });
          return true;
        } catch (error) {
          return false;
        }
      }, this));

      this._busy = false;
      this._dialog = false;
      this._render();
      const messages = channels.map(function (channel, index) {
        if (!confirmed[index] || calls[index].status !== "fulfilled") {
          return channel.name + ": прибор не подтвердил запись. Корректировка сохранена.";
        }
        if (!resets[index]) {
          return channel.name + ": показание записано, но корректировку не удалось обнулить. Проверьте её вручную.";
        }
        return channel.name + ": запись подтверждена, корректировка обнулена.";
      });
      alert(messages.join("\n"));
    } catch (error) {
      waiters.forEach(function (waiter) {
        clearTimeout(waiter.timer);
        if (!waiter.done) {
          waiter.done = true;
          waiter.resolve(false);
        }
      });
      if (unsubscribe) unsubscribe();
      this._busy = false;
      this._render();
      alert("Ошибка фиксации: " + (error.message || error));
    }
  }
}

class CommonMeterCardEditor extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({mode: "open"});
    this._config = {channels: []};
    this._hass = null;
    this._forms = {};
    this._formDataCache = {};
    this._renderingForms = false;
  }

  set hass(value) {
    this._hass = value;
    Object.keys(this._forms).forEach(function (key) {
      this._forms[key].hass = value;
    }, this);
    if (!this._forms.common) this._createForm();
    else this._refreshEntitySchemas();
  }

  setConfig(config) {
    const nextConfig = normalizeConfig(config);
    const changed = !sameValue(this._config, nextConfig);
    this._config = nextConfig;
    if (!this._forms.common) this._createForm();
    else if (changed) this._renderForms();
  }

  _entitySelector(domain, deviceId, deviceScoped) {
    if (domain === "input_number") return {entity: {filter: {domain: domain}}};
    if (!deviceScoped) return {entity: {filter: {domain: domain}}};
    const entities = this._hass && this._hass.entities ? this._hass.entities : [];
    const includeEntities = deviceId ? (Array.isArray(entities)
      ? entities.filter(function (entry) {
        return !!entry && entry.device_id === deviceId && !!entry.entity_id &&
          (!domain || entry.entity_id.indexOf(domain + ".") === 0);
      }).map(function (entry) {
        return entry.entity_id;
      })
      : Object.keys(entities).filter(function (entityId) {
        const entry = entities[entityId];
        return !!entry && entry.device_id === deviceId && (!domain || entityId.indexOf(domain + ".") === 0);
      })) : [];
    return {entity: {include_entities: includeEntities}};
  }

  _commonSchema() {
    const deviceSelector = {device: {}};
    return [
      {name: "name", label: "Название карточки", required: false, selector: {text: {}}},
      {name: "device_id", label: "Устройство Home Assistant", required: false, selector: deviceSelector},
      {name: "battery_sensor", label: "Сенсор батареи", disabled: !this._config.device_id, required: false, selector: this._entitySelector("sensor", this._config.device_id, true)},
      {name: "signal_sensor", label: "Сенсор уровня сигнала", disabled: !this._config.device_id, required: false, selector: this._entitySelector("sensor", this._config.device_id, true)},
      {name: "secondary_info", label: "Дополнительная информация", required: false, selector: {select: {mode: "dropdown", options: [
        {value: "last-changed", label: "Last changed"},
        {value: "last-updated", label: "Last updated"},
        {value: "entity-id", label: "Entity ID"},
        {value: "none", label: "Не показывать"}
      ]}}},
      {name: "show_battery_signal_values", label: "Показывать числовые значения заряда батареи и уровня сигнала", required: false, selector: {boolean: {}}}
    ];
  }

  _channelSchema() {
    const deviceId = this._config.device_id;
    return [
      {name: "name", label: "Название канала", required: false, selector: {text: {}}},
      {name: "meter", label: "Номер счётчика", required: false, selector: {text: {}}},
      {name: "icon", label: "Иконка", required: false, selector: {icon: {}}},
      {name: "color", label: "Цвет иконки", required: false, selector: {color_rgb: {}}},
      {name: "sensor", label: "Сенсор показаний", required: false, selector: this._entitySelector("sensor", deviceId, false)},
      {name: "number", label: "Исходный сенсор прибора", disabled: !deviceId, required: false, selector: this._entitySelector(null, deviceId, true)},
      {name: "coefficient", label: "Коэффициент пересчёта для отображения", required: false, selector: {number: {min: 0.000001, max: 1000000, step: 0.000001, mode: "box"}}},
      {name: "correction", label: "Корректировка", required: false, selector: this._entitySelector("input_number")},
      {name: "initial_value", label: "Начальное значение", required: false, selector: this._entitySelector("input_number")},
      {name: "allow_device_correction", label: "Разрешить применение корректировки в приборе", required: false, selector: {boolean: {}}}
    ];
  }

  _createForm() {
    if (!this.shadowRoot || !this._hass || this._forms.common) return;
    this.shadowRoot.innerHTML =
      '<style>' +
      ':host{display:block}.editor-section{display:block;margin:0 0 18px;padding:0 0 14px;border-bottom:1px solid var(--divider-color)}' +
      '.editor-section h3{font-size:14px;font-weight:600;margin:0 0 8px;color:var(--primary-text-color)}' +
      '.channel-head{display:flex;align-items:center;justify-content:space-between;gap:12px}.remove-channel{border:0;background:transparent;color:var(--error-color);cursor:pointer;padding:6px}.remove-channel ha-icon{color:var(--error-color);--mdc-icon-size:20px}' +
      '#add-channel{display:flex;align-items:center;justify-content:center;width:38px;height:38px;margin:0 0 18px;border:1px solid var(--divider-color);border-radius:50%;background:var(--secondary-background-color);color:var(--primary-text-color);font-size:26px;cursor:pointer}' +
      '</style><section class="editor-section"><h3>Общие настройки</h3><ha-form id="common"></ha-form></section>' +
      '<div id="channels"></div><button id="add-channel" type="button" aria-label="Добавить канал">+</button>';

    const commonForm = this.shadowRoot.getElementById("common");
    commonForm.hass = this._hass;
    commonForm.computeLabel = function (schema) {
      return schema.label || schema.name;
    };
    commonForm.addEventListener("value-changed", function (event) {
      this._handleFormChange("common", event);
    }.bind(this));
    this._forms.common = commonForm;

    this.shadowRoot.getElementById("add-channel").addEventListener("click", function () {
      const channels = this._config.channels.slice();
      channels.push({
        id: "channel-" + Date.now() + "-" + (channels.length + 1),
        name: "",
        meter: "",
        icon: "",
        color: "",
        sensor: "",
        number: "",
        coefficient: 1,
        correction: "",
        initial_value: "",
        allow_device_correction: false
      });
      this._updateConfig({channels: channels});
      this._renderForms();
    }.bind(this));
    this._renderForms();
  }

  _handleFormChange(formKey, event) {
    if (this._renderingForms) return;
    const form = this._forms[formKey];
    if (!form) return;
    const schema = form.schema || [];
    const incoming = event.detail && event.detail.value || {};
    const values = {};
    schema.forEach(function (item) {
      let value = incoming[item.name];
      if (value === undefined || value === null) value = "";
      values[item.name] = value;
    });
    if (formKey === "common") {
      const previousDevice = this._config.device_id || "";
      const nextDevice = values.device_id || "";
      if (previousDevice !== nextDevice) {
        const detected = this._detectDeviceSensors(nextDevice);
        values.battery_sensor = detected.battery || "";
        values.signal_sensor = detected.signal || "";
      }
      if (previousDevice !== nextDevice) {
        values.channels = this._config.channels.map(function (channel) {
          return Object.assign({}, channel, {sensor: "", number: ""});
        });
      }
      this._updateConfig(values);
      if (previousDevice !== nextDevice) this._renderForms();
      return;
    }
    const channelIndex = Number(formKey.split("-")[1]);
    if (!Number.isInteger(channelIndex) || !this._config.channels[channelIndex]) return;
    const channels = this._config.channels.slice();
    if (values.coefficient === "") values.coefficient = 1;
    channels[channelIndex] = Object.assign({}, channels[channelIndex], values);
    this._updateConfig({channels: channels});
  }

  _detectDeviceSensors(deviceId) {
    const result = {battery: "", signal: ""};
    if (!deviceId || !this._hass || !this._hass.entities) return result;
    Object.keys(this._hass.entities).forEach(function (entityId) {
      const registryEntry = this._hass.entities[entityId];
      if (!registryEntry || registryEntry.device_id !== deviceId || !entityId.startsWith("sensor.")) return;
      const state = this._hass.states && this._hass.states[entityId];
      const deviceClass = state && state.attributes ? state.attributes.device_class : registryEntry.device_class;
      if (deviceClass === "battery" && !result.battery) result.battery = entityId;
      if ((deviceClass === "signal_strength" || deviceClass === "signal") && !result.signal) result.signal = entityId;
    }, this);
    return result;
  }

  _updateConfig(changes) {
    const nextConfig = Object.assign({}, this._config, changes);
    if (sameValue(this._config, nextConfig)) return;
    this._config = nextConfig;
    this.dispatchEvent(new CustomEvent("config-changed", {
      detail: {config: this._config},
      bubbles: true,
      composed: true
    }));
  }

  _refreshEntitySchemas() {
    if (!this._forms.common) return;
    const commonSchema = this._commonSchema();
    if (!sameValue(this._forms.common.schema || [], commonSchema)) this._forms.common.schema = commonSchema;
    Object.keys(this._forms).forEach(function (key) {
      if (key.indexOf("channel-") !== 0) return;
      const form = this._forms[key];
      const schema = this._channelSchema();
      if (form && !sameValue(form.schema || [], schema)) form.schema = schema;
    }, this);
  }

  _renderForms() {
    if (!this._forms.common || !this._hass) return;
    this._renderingForms = true;
    this._formDataCache = {};
    const commonSchema = this._commonSchema();
    this._setForm(this._forms.common, "common", commonSchema, this._formData(commonSchema, this._config));
    const channelsRoot = this.shadowRoot.getElementById("channels");
    this._forms = {common: this._forms.common};
    channelsRoot.innerHTML = "";
    this._config.channels.forEach(function (channel, index) {
      const formKey = "channel-" + index;
      let section = document.createElement("section");
      section.className = "editor-section";
      section.innerHTML = '<div class="channel-head"><h3>Канал ' + (index + 1) + '</h3><button class="remove-channel" type="button" aria-label="Удалить канал"><ha-icon icon="mdi:delete"></ha-icon></button></div><ha-form></ha-form>';
      channelsRoot.appendChild(section);
      section.querySelector(".remove-channel").addEventListener("click", function () {
        const channels = this._config.channels.filter(function (item) { return item.id !== channel.id; });
        this._updateConfig({channels: channels});
        this._renderForms();
      }.bind(this));
      const form = section.querySelector("ha-form");
      form.hass = this._hass;
      form.computeLabel = function (schema) { return schema.label || schema.name; };
      form.addEventListener("value-changed", function (event) {
        this._handleFormChange(formKey, event);
      }.bind(this));
      this._forms[formKey] = form;
      const schema = this._channelSchema();
      this._setForm(form, formKey, schema, this._formData(schema, channel));
    }, this);
    this._renderingForms = false;
  }

  _formData(schema, source) {
    const data = {};
    schema.forEach(function (item) {
      if (Object.prototype.hasOwnProperty.call(source || {}, item.name)) {
        const value = source[item.name];
        data[item.name] = value === undefined || value === null ? "" : value;
      } else {
        data[item.name] = "";
      }
    });
    return data;
  }

  _setForm(form, key, schema, data) {
    const schemaChanged = !sameValue(form.schema || [], schema);
    const dataChanged = !sameValue(this._formDataCache[key], data);
    if (schemaChanged) form.schema = schema;
    if (dataChanged) {
      form.data = data;
      this._formDataCache[key] = Object.assign({}, data);
    }
  }
}

if (!customElements.get("ha-common-meter-card")) {
  customElements.define("ha-common-meter-card", CommonMeterCard);
}
if (!customElements.get("ha-common-meter-card-editor")) {
  customElements.define("ha-common-meter-card-editor", CommonMeterCardEditor);
}
window.customCards = window.customCards || [];
window.customCards.push({
  type: "ha-common-meter-card",
  name: "Common Meter Card",
  description: "Универсальная карточка счётчиков с несколькими каналами и корректировками."
});
