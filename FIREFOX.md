# Locator Lab для Firefox

1. Откройте `about:debugging#/runtime/this-firefox`.
2. Нажмите «Загрузить временное дополнение».
3. Выберите `extension-firefox/manifest.json` или архив `Locator-Lab-Firefox.zip`.
4. На нужном сайте нажмите Locator Lab → «Выбрать элемент».

Копируется только строка селектора: `[data-testid="submit"]`, `button:has-text("Продолжить")`, `text="Продолжить"`, CSS или XPath.

Firefox 140+. Проверено в Firefox 152.0.6 на Windows.

Сборка не подписана Mozilla, поэтому временная установка действует до перезапуска Firefox. Для постоянной установки требуется подпись Mozilla: https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/

Исходники общие с версией Opera. `npm run build` пересобирает обе версии, `npm run test:firefox` проверяет установленный Firefox через Selenium. Дополнение не отправляет данные и запрашивает только activeTab, scripting, storage и clipboardWrite.
