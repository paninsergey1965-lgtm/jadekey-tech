function setupCheckoutFields(form, payButton, service) {
  const fields = form.elements;
  const consent = fields.termsAccepted;
  const hint = form.querySelector('#checkout-hint');
  const label = form.querySelector('#delivery-query-label');
  const status = form.querySelector('#delivery-status');
  const list = form.querySelector('#delivery-options');
  const noApartmentBox = form.querySelector('#no-apartment');
  let selected = null;
  let request = null;
  let timer;
  let busy = false;

  function target() {
    return fields.delivery.value === 'cdek-point' ? 'point' : 'address';
  }

  function deliveryReady() {
    return selected && (target() === 'point' || selected.apartment || fields.noApartment.checked);
  }

  function update() {
    const complete = Boolean(fields.name.value.trim() && fields.phone.value.trim() &&
      fields.email.validity.valid && /^\S+@\S+\.\S+$/.test(fields.email.value) && deliveryReady());
    if (!complete) consent.checked = false;
    consent.disabled = !complete;
    payButton.disabled = busy || !complete || !consent.checked;
    hint.hidden = complete;
  }

  function clearSelection() {
    selected = null;
    fields.noApartment.checked = false;
    noApartmentBox.hidden = true;
    consent.checked = false;
    update();
  }

  function showOptions(options) {
    list.replaceChildren();
    for (const option of options) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'delivery-option';
      button.textContent = option.label;
      button.onclick = () => {
        selected = option;
        fields.addressSearch.value = option.label;
        noApartmentBox.hidden = target() === 'point' || option.apartment;
        list.replaceChildren();
        status.textContent = noApartmentBox.hidden
          ? 'Адрес выбран.'
          : 'Для квартиры или офиса дополните адрес и выберите его из списка.';
        update();
      };
      list.append(button);
    }
  }

  async function search(query, mode) {
    const controller = new AbortController();
    request = controller;
    status.textContent = 'Ищем адрес…';
    try {
      const response = await fetch(service, { method: 'POST', signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delivery-options', deliveryTarget: mode, query }) });
      const result = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) {
        status.textContent = result.message || 'Проверка адреса временно недоступна.';
        return;
      }
      const options = result.options || [];
      showOptions(options);
      status.textContent = options.length
        ? 'Выберите нужный вариант из списка.'
        : mode === 'point' ? 'Пункт не найден. Проверьте индекс или код.' : 'Адрес не найден. Уточните город, улицу и дом.';
    } catch (_) {
      if (!controller.signal.aborted) status.textContent = 'Проверка адреса временно недоступна.';
    }
  }

  function onQuery() {
    clearTimeout(timer);
    request?.abort();
    list.replaceChildren();
    clearSelection();
    const query = fields.addressSearch.value.trim();
    const mode = target();
    if (mode === 'point' && !(/^[1-9]\d{5}$/.test(query) || /^[a-z][a-z0-9-]{2,19}$/i.test(query))) {
      status.textContent = 'Введите индекс или код пункта СДЭК.';
      return;
    }
    if (query.length < 4 && mode === 'address') {
      status.textContent = 'Начните с города или посёлка.';
      return;
    }
    timer = setTimeout(() => search(query, mode), 350);
  }

  fields.addressSearch.addEventListener('input', onQuery);
  fields.delivery.addEventListener('change', () => {
    label.textContent = target() === 'point' ? 'Индекс или код пункта СДЭК' : 'Город, улица, дом и квартира';
    fields.addressSearch.value = '';
    onQuery();
  });
  fields.noApartment.addEventListener('change', () => {
    status.textContent = fields.noApartment.checked
      ? 'Адрес выбран.'
      : 'Для квартиры или офиса дополните адрес и выберите его из списка.';
  });
  form.addEventListener('input', update);
  form.addEventListener('change', update);
  window.addEventListener('pageshow', update);
  update();

  return {
    ready() { update(); return !payButton.disabled; },
    delivery() {
      return {
        delivery: target() === 'point' ? 'cdek' : fields.delivery.value,
        deliveryTarget: target(),
        deliveryRef: selected?.ref,
        noApartment: fields.noApartment.checked
      };
    },
    setBusy(value) { busy = value; update(); }
  };
}
