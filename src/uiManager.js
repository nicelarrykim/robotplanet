import { WEAPONS, ARMORS, FACTORY_TABS } from './gameData.js';
import { getShoreV, getPathCenterU, getPathHalfWidthU } from './stageConfig.js';

export function createUIManager(stage, loadout, callbacks) {
    const worldOverlay = document.getElementById('world-overlay');
    const battleHud = document.getElementById('battle-hud');
    const mainScreen = document.getElementById('main-screen');
    const factoryScreen = document.getElementById('factory-screen');
    const resultScreen = document.getElementById('result-screen');
    const engineStatusEl = document.getElementById('engine-status');

    const mainLoadoutEl = document.getElementById('main-loadout');
    const factoryTabsEl = document.getElementById('factory-tabs');
    const factoryContentEl = document.getElementById('factory-content');
    const factoryLoadoutBadge = document.getElementById('factory-loadout-badge');

    const pHpText = document.getElementById('p-hp-text');
    const pHpFill = document.getElementById('p-hp-fill');
    const pMetaEl = document.getElementById('p-meta');

    const eHpText = document.getElementById('e-hp-text');
    const eHpFill = document.getElementById('e-hp-fill');
    const eMetaEl = document.getElementById('e-meta');

    const perfEl = document.getElementById('perf-stats');
    const qualityBtn = document.getElementById('quality-btn');
    const minimapCanvas = document.getElementById('minimap-canvas');
    const minimapCtx = minimapCanvas.getContext('2d');
    const minimapBase = document.createElement('canvas');
    const minimapW = 160;
    const minimapH = Math.max(76, Math.round(minimapW * (stage.depth / stage.width)));
    minimapCanvas.width = minimapW;
    minimapCanvas.height = minimapH;
    minimapBase.width = minimapW;
    minimapBase.height = minimapH;
    const minimapBaseCtx = minimapBase.getContext('2d');
    const resultBadge = document.getElementById('result-badge');
    const resultTitle = document.getElementById('result-title');
    const resultDesc = document.getElementById('result-desc');

    let activeFactoryTab = 'weapon';

    // Create overhead unit tags
    function makeUnitTag(label, isEnemy) {
        const el = document.createElement('div');
        el.className = 'unit-tag';
        el.innerHTML = `
            <span class="unit-label">${label}</span>
            <div class="unit-hp-track">
                <div class="unit-hp-fill ${isEnemy ? 'enemy' : 'player'}"></div>
            </div>
        `;
        worldOverlay.appendChild(el);
        return {
            el,
            labelEl: el.querySelector('.unit-label'),
            hpFill: el.querySelector('.unit-hp-fill')
        };
    }

    const playerTag = makeUnitTag('플레이어', false);
    const enemyTag = makeUnitTag('적 로봇', true);

    const floatingPopups = [];
    function spawnFloatingPopup(worldX, worldZ, text, kind = 'info') {
        const el = document.createElement('div');
        el.className = 'float-popup';
        el.textContent = text;
        const colors = {
            'hit-enemy': '#ffe066',
            'hit-player': '#ff6b6b',
            block: '#5ef2ff',
            camo: '#7cffb2',
            warn: '#ffae5c',
            info: '#ffffff'
        };
        el.style.color = colors[kind] || '#ffffff';
        worldOverlay.appendChild(el);
        floatingPopups.push({
            el,
            worldX,
            worldY: stage.wallHeight * 1.45,
            worldZ,
            age: 0,
            duration: 0.9
        });
    }

    function renderLoadoutSummary() {
        const w = WEAPONS[loadout.weapon] || WEAPONS.fist;
        const a = ARMORS[loadout.armor] || ARMORS.none;
        mainLoadoutEl.innerHTML = `
            <div class="loadout-chip">무기: <strong>${w.name}</strong> (데미지 ${w.damage})</div>
            <div class="loadout-chip">갑옷: <strong>${a.name}</strong></div>
        `;
        factoryLoadoutBadge.textContent = `현재 장착 — 무기: ${w.name} / 갑옷: ${a.name}`;
    }

    function renderFactory() {
        renderLoadoutSummary();
        factoryTabsEl.innerHTML = '';
        for (const tab of FACTORY_TABS) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `tab-btn ${activeFactoryTab === tab.id ? 'active' : ''}`;
            btn.textContent = tab.label;
            btn.addEventListener('click', () => {
                activeFactoryTab = tab.id;
                renderFactory();
            });
            factoryTabsEl.appendChild(btn);
        }

        factoryContentEl.innerHTML = '';

        if (activeFactoryTab === 'weapon') {
            const grid = document.createElement('div');
            grid.className = 'item-grid';
            for (const key of ['gun', 'sword', 'bomb', 'fist']) {
                const w = WEAPONS[key];
                const selected = loadout.weapon === w.id;
                const card = document.createElement('div');
                card.className = `item-card ${selected ? 'selected' : ''}`;
                card.innerHTML = `
                    <div>
                        <div class="item-title">${w.name}${w.id === 'fist' ? ' (기본)' : ''}</div>
                        <div class="item-desc">${w.desc}</div>
                    </div>
                    <button class="btn ${selected ? '' : 'secondary'}" type="button">
                        ${selected ? '장착 중' : '장착하기'}
                    </button>
                `;
                card.querySelector('button').addEventListener('click', () => {
                    loadout.weapon = w.id;
                    renderFactory();
                });
                grid.appendChild(card);
            }
            factoryContentEl.appendChild(grid);
        } else if (activeFactoryTab === 'armor') {
            const grid = document.createElement('div');
            grid.className = 'item-grid';
            for (const key of ['underwater', 'standard', 'camo', 'none']) {
                const a = ARMORS[key];
                const selected = loadout.armor === a.id;
                const card = document.createElement('div');
                card.className = `item-card ${selected ? 'selected' : ''}`;
                card.innerHTML = `
                    <div>
                        <div class="item-title">${a.name}${a.id === 'none' ? ' (기본)' : ''}</div>
                        <div class="item-desc">${a.desc}</div>
                    </div>
                    <button class="btn ${selected ? '' : 'secondary'}" type="button">
                        ${selected ? '착용 중' : '착용하기'}
                    </button>
                `;
                card.querySelector('button').addEventListener('click', () => {
                    loadout.armor = a.id;
                    renderFactory();
                });
                grid.appendChild(card);
            }
            factoryContentEl.appendChild(grid);
        } else {
            const tabObj = FACTORY_TABS.find((t) => t.id === activeFactoryTab);
            const box = document.createElement('div');
            box.className = 'placeholder-box';
            box.innerHTML = `<strong>${tabObj.label}</strong> 탭은 추후 정의 예정입니다.<br>현재는 <strong>무기</strong>와 <strong>갑옷</strong> 탭에서 장비를 선택해 전투할 수 있습니다.`;
            factoryContentEl.appendChild(box);
        }
    }

    function setScreen(mode) {
        mainScreen.classList.toggle('hidden', mode !== 'menu');
        factoryScreen.classList.toggle('hidden', mode !== 'factory');
        resultScreen.classList.toggle('hidden', mode !== 'result');
        battleHud.classList.toggle('hidden', mode !== 'battle');
        worldOverlay.classList.toggle('hidden', mode !== 'battle');
        if (mode === 'menu') renderLoadoutSummary();
        if (mode === 'factory') renderFactory();
    }

    function showResult(playerWon, playerState, enemyState) {
        setScreen('result');
        resultBadge.textContent = playerWon ? 'VICTORY' : 'DEFEAT';
        resultTitle.textContent = playerWon ? '승리!' : '패배...';
        const ew = WEAPONS[enemyState.weapon]?.name || '주먹';
        const ea = ARMORS[enemyState.armor]?.name || '맨몸';
        resultDesc.textContent = playerWon
            ? `적 로봇(${ew} / ${ea})을 쓰러뜨렸습니다! 남은 에너지: ${playerState.hp}`
            : `적 로봇(${ew} / ${ea}, 남은 에너지 ${enemyState.hp})에게 패배했습니다.`;
    }

    function formatUnitPills(st) {
        const w = WEAPONS[st.weapon] || WEAPONS.fist;
        const a = ARMORS[st.armor] || ARMORS.none;
        const pills = [`<span class="pill accent">${w.name} (${w.damage})</span>`];

        if (st.weapon === 'gun') {
            if (st.reloadTimer > 0) {
                pills.push(`<span class="pill accent">재장전 ${st.reloadTimer.toFixed(1)}s</span>`);
            } else {
                pills.push(`<span class="pill">탄약 ${st.ammo}/${WEAPONS.gun.maxAmmo}</span>`);
            }
        } else if (st.weapon === 'sword' && st.guarding) {
            pills.push('<span class="pill accent">방어 중</span>');
        }

        pills.push(`<span class="pill">${a.name}</span>`);
        pills.push(`<span class="pill">이속 ${st.currentSpeedStat}${st.inWater ? ' (물속)' : ''}</span>`);

        if (st.armor === 'camo') {
            if (st.camoActive) {
                pills.push(
                    st.camoSuccess
                        ? `<span class="pill camo-ok">위장 성공 ${st.camoTimer.toFixed(1)}s</span>`
                        : `<span class="pill camo-fail">위장 실패 ${st.camoTimer.toFixed(1)}s</span>`
                );
            } else if (st.camoCooldown > 0) {
                pills.push(`<span class="pill">위장 쿨 ${Math.ceil(st.camoCooldown)}s</span>`);
            } else {
                pills.push('<span class="pill camo-ok">M 위장 준비</span>');
            }
        }
        if (st.visionFovDeg) {
            const holdInfo = st.visionHoldTimer > 0 && st.visionFovDeg > 90
                ? ` (${st.visionHoldTimer.toFixed(1)}s)`
                : '';
            pills.push(`<span class="pill">시야 ${st.visionFovDeg}°${holdInfo}</span>`);
        }
        return pills.join('');
    }

    function updateMinimapWalls(walls) {
        const ctx = minimapBaseCtx;
        ctx.fillStyle = '#e5be6a';
        ctx.fillRect(0, 0, minimapW, minimapH);

        // Center road
        ctx.fillStyle = '#f8ecd0';
        for (let py = 0; py < minimapH; py++) {
            const v = py / minimapH;
            const cx = getPathCenterU(v) * minimapW;
            const hw = getPathHalfWidthU(v) * minimapW;
            ctx.fillRect(cx - hw, py, hw * 2, 1.5);
        }

        // Curved ocean (bottom ~1/5)
        ctx.fillStyle = '#1ca0c7';
        ctx.beginPath();
        ctx.moveTo(0, minimapH);
        for (let px = 0; px <= minimapW; px += 2) {
            const u = px / minimapW;
            ctx.lineTo(px, getShoreV(u) * minimapH);
        }
        ctx.lineTo(minimapW, minimapH);
        ctx.closePath();
        ctx.fill();

        // Walls
        const cellW = (stage.cellSize / stage.width) * minimapW;
        const cellH = (stage.cellSize / stage.depth) * minimapH;
        for (const wall of walls) {
            const isWood = wall.style === 'driftwood';
            for (const c of wall.cells) {
                const mx = (c.x / stage.width + 0.5) * minimapW - cellW * 0.5;
                const my = (c.z / stage.depth + 0.5) * minimapH - cellH * 0.5;
                ctx.fillStyle = isWood ? '#7e4822' : '#9c622b';
                ctx.fillRect(mx, my, cellW + 0.5, cellH + 0.5);
                ctx.fillStyle = isWood ? '#b5733c' : '#d69750';
                ctx.fillRect(mx + 0.8, my + 0.8, Math.max(1, cellW - 1.6), Math.max(1, cellH - 1.6));
            }
        }
    }

    function drawMinimapDot(unit, color) {
        if (unit.state.hp <= 0) return;
        const mx = (unit.state.x / stage.width + 0.5) * minimapW;
        const my = (unit.state.z / stage.depth + 0.5) * minimapH;
        const rad = (unit.state.facingDeg * Math.PI) / 180;

        // Tiny facing indicator
        minimapCtx.strokeStyle = '#ffffff';
        minimapCtx.lineWidth = 1.6;
        minimapCtx.beginPath();
        minimapCtx.moveTo(mx, my);
        minimapCtx.lineTo(mx + Math.sin(rad) * 7, my + Math.cos(rad) * 7);
        minimapCtx.stroke();

        // Dot
        minimapCtx.fillStyle = color;
        minimapCtx.strokeStyle = '#ffffff';
        minimapCtx.lineWidth = 1.5;
        minimapCtx.beginPath();
        minimapCtx.arc(mx, my, 4.2, 0, Math.PI * 2);
        minimapCtx.fill();
        minimapCtx.stroke();
    }

    let tempScreen = null;
    let tempWorld = null;
    function projectToScreen(pc, cameraComp, x, y, z) {
        if (!tempScreen) tempScreen = new pc.Vec3();
        if (!tempWorld) tempWorld = new pc.Vec3();
        tempWorld.set(x, y, z);
        cameraComp.worldToScreen(tempWorld, tempScreen);
        return tempScreen;
    }

    function updateUnitOverlay(pc, tag, unit, cameraComp, labelPrefix, isVisibleToViewer = true) {
        const st = unit.state;
        const visible = isVisibleToViewer && st.hp > 0;
        tag.el.classList.toggle('hidden', !visible);
        if (!visible) return;

        // Read directly from the synced 3D entity position so the HUD tag and robot mesh never separate
        const entityPos = unit.entity.getLocalPosition();
        const screen = projectToScreen(pc, cameraComp, entityPos.x, stage.wallHeight * 1.38, entityPos.z);
        tag.el.style.left = `${screen.x}px`;
        tag.el.style.top = `${screen.y}px`;
        tag.hpFill.style.width = `${Math.max(0, (st.hp / st.maxHp) * 100)}%`;

        let suffix = '';
        if (st.camoActive) suffix = st.camoSuccess ? ' (은신)' : ' (발각)';
        else if (st.guarding) suffix = ' (방어)';
        tag.labelEl.textContent = `${labelPrefix} ${st.hp}${suffix}`;
    }

    function updateBattleHUD(pc, dt, cameraComp, player, enemy, fpsText, visibilityState = {}) {
        const ps = player.state;
        const es = enemy.state;
        const playerSeesEnemy = visibilityState.playerSeesEnemy ?? false;
        const aiSeesPlayer = visibilityState.aiSeesPlayer ?? false;
        const aiHasLkp = visibilityState.aiHasLkp ?? false;

        pHpText.textContent = `${ps.hp} / ${ps.maxHp}`;
        pHpFill.style.width = `${Math.max(0, (ps.hp / ps.maxHp) * 100)}%`;
        const pSightPill = aiSeesPlayer
            ? '<span class="pill camo-fail">적에게 발각됨</span>'
            : (aiHasLkp
                ? '<span class="pill accent">적 마지막 위치 수색</span>'
                : '<span class="pill camo-ok">적 시야 밖</span>');
        pMetaEl.innerHTML = formatUnitPills(ps) + pSightPill;

        eHpText.textContent = `${es.hp} / ${es.maxHp}`;
        eHpFill.style.width = `${Math.max(0, (es.hp / es.maxHp) * 100)}%`;
        const eSightPill = playerSeesEnemy
            ? '<span class="pill">내 시야에 포착</span>'
            : '<span class="pill accent">내 시야 밖 (미니맵 참고)</span>';
        eMetaEl.innerHTML = formatUnitPills(es) + eSightPill;

        if (fpsText) perfEl.textContent = fpsText;

        // Render minimap: static terrain/walls + player blue dot + enemy red dot
        minimapCtx.drawImage(minimapBase, 0, 0);
        drawMinimapDot(enemy, '#ff3b3b');
        drawMinimapDot(player, '#2699ff');

        updateUnitOverlay(pc, playerTag, player, cameraComp, '나', true);
        updateUnitOverlay(pc, enemyTag, enemy, cameraComp, '적', playerSeesEnemy);

        for (let i = floatingPopups.length - 1; i >= 0; i--) {
            const p = floatingPopups[i];
            p.age += dt;
            if (p.age >= p.duration) {
                p.el.remove();
                floatingPopups.splice(i, 1);
                continue;
            }
            const t = p.age / p.duration;
            const screen = projectToScreen(pc, cameraComp, p.worldX, p.worldY + t * stage.cellSize * 0.9, p.worldZ);
            p.el.style.left = `${screen.x}px`;
            p.el.style.top = `${screen.y}px`;
            p.el.style.opacity = `${1 - t}`;
        }
    }

    function clearPopups() {
        for (const p of floatingPopups) p.el.remove();
        floatingPopups.length = 0;
    }

    // Bind UI buttons
    document.getElementById('start-game-btn').addEventListener('click', () => callbacks.onStartGame());
    document.getElementById('open-factory-btn').addEventListener('click', () => setScreen('factory'));
    document.getElementById('factory-back-btn').addEventListener('click', () => setScreen('menu'));
    document.getElementById('factory-start-btn').addEventListener('click', () => callbacks.onStartGame());
    document.getElementById('factory-reset-btn').addEventListener('click', () => {
        loadout.weapon = 'fist';
        loadout.armor = 'none';
        renderFactory();
    });
    document.getElementById('regen-btn').addEventListener('click', () => callbacks.onRegenerateWalls());
    document.getElementById('to-menu-btn').addEventListener('click', () => callbacks.onBackToMenu());
    document.getElementById('retry-btn').addEventListener('click', () => callbacks.onStartGame());
    document.getElementById('result-factory-btn').addEventListener('click', () => setScreen('factory'));
    document.getElementById('result-menu-btn').addEventListener('click', () => setScreen('menu'));
    qualityBtn.addEventListener('click', () => callbacks.onToggleQuality());

    renderLoadoutSummary();

    return {
        setScreen,
        showResult,
        spawnFloatingPopup,
        updateMinimapWalls,
        updateBattleHUD,
        clearPopups,
        setQualityLabel: (highQuality) => {
            qualityBtn.textContent = highQuality ? '품질: 고사양' : '품질: 저사양';
        },
        setEngineStatus: (text, isError = false) => {
            if (!engineStatusEl) return;
            engineStatusEl.textContent = text;
            engineStatusEl.classList.toggle('error', isError);
        }
    };
}
