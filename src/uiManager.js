import { WEAPONS, ARMORS, FACTORY_TABS, RESOLUTION_PRESETS } from './gameData.js';
import { getShoreV, getPathCenterU, getPathHalfWidthU } from './stageConfig.js';

export function createUIManager(stage, loadout, callbacks) {
    const worldOverlay = document.getElementById('world-overlay');
    const battleHud = document.getElementById('battle-hud');
    const mainScreen = document.getElementById('main-screen');
    const factoryScreen = document.getElementById('factory-screen');
    const resultScreen = document.getElementById('result-screen');
    const engineStatusEl = document.getElementById('engine-status');

    const mainLoadoutEl = document.getElementById('main-loadout');
    const resolutionOptionsEl = document.getElementById('resolution-options');
    const factoryTabsEl = document.getElementById('factory-tabs');
    const factoryContentEl = document.getElementById('factory-content');
    const factoryLoadoutBadge = document.getElementById('factory-loadout-badge');

    const pHpText = document.getElementById('p-hp-text');
    const pHpFill = document.getElementById('p-hp-fill');
    const pMetaEl = document.getElementById('p-meta');

    const enemyCard = document.getElementById('enemy-status-card');
    const enemyLegendEl = document.getElementById('minimap-enemy-legend');
    const heartLegendEl = document.getElementById('minimap-heart-legend');
    const heartStatusEl = document.getElementById('heart-status');
    const eHpText = document.getElementById('e-hp-text');
    const eHpFill = document.getElementById('e-hp-fill');
    const eMetaEl = document.getElementById('e-meta');

    const perfEl = document.getElementById('perf-stats');
    const reloadWarningEl = document.getElementById('reload-warning');
    const qualityBtn = document.getElementById('quality-btn');
    const debugBtn = document.getElementById('debug-btn');
    const debugCanvas = document.getElementById('ai-debug-canvas');
    const debugCtx = debugCanvas.getContext('2d');
    const minimapCanvas = document.getElementById('minimap-canvas');
    const minimapCtx = minimapCanvas.getContext('2d');
    const minimapBase = document.createElement('canvas');
    const minimapW = 160;
    let minimapH = Math.max(76, Math.round(minimapW * (stage.depth / stage.width)));
    minimapCanvas.width = minimapW;
    minimapCanvas.height = minimapH;
    minimapBase.width = minimapW;
    minimapBase.height = minimapH;
    const minimapBaseCtx = minimapBase.getContext('2d');

    function resizeMinimap() {
        minimapH = Math.max(76, Math.round(minimapW * (stage.depth / stage.width)));
        minimapCanvas.height = minimapH;
        minimapBase.height = minimapH;
    }
    const resultBadge = document.getElementById('result-badge');
    const resultTitle = document.getElementById('result-title');
    const resultDesc = document.getElementById('result-desc');

    let activeFactoryTab = 'weapon';
    let reloadWarningTimer = 0;

    // Cached HUD strings to skip redundant DOM / innerHTML writes every frame
    let lastPHpText = '';
    let lastPHpWidth = '';
    let lastPMetaHtml = '';
    let lastEHpText = '';
    let lastEHpWidth = '';
    let lastEMetaHtml = '';
    let lastHeartStatus = '';
    let lastEnemyLegendHidden = null;
    let lastHeartLegendHidden = null;
    let lastEnemyCardHidden = null;
    let lastFpsText = '';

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
            heal: '#ff82b8',
            warn: '#ffae5c',
            info: '#ffffff'
        };
        el.style.color = colors[kind] || '#ffffff';
        worldOverlay.appendChild(el);
        floatingPopups.push({
            el,
            worldX,
            worldY: stage.cellSize * 1.5,
            worldZ,
            age: 0,
            duration: 0.9
        });
    }

    function renderResolutionOptions() {
        if (!resolutionOptionsEl) return;
        resolutionOptionsEl.innerHTML = '';
        for (const preset of Object.values(RESOLUTION_PRESETS)) {
            const active = loadout.resolution === preset.id;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `res-btn ${active ? 'active' : ''}`;
            btn.textContent = `${preset.label} (${preset.subLabel})`;
            btn.addEventListener('click', () => {
                callbacks.onSelectResolution?.(preset.id);
            });
            resolutionOptionsEl.appendChild(btn);
        }
    }

    function renderLoadoutSummary() {
        const w = WEAPONS[loadout.weapon] || WEAPONS.gun;
        const a = ARMORS[loadout.armor] || ARMORS.none;
        const res = RESOLUTION_PRESETS[loadout.resolution] || RESOLUTION_PRESETS['1920x1200'];
        mainLoadoutEl.innerHTML = `
            <div class="loadout-chip">무기: <strong>${w.name}</strong> (데미지 ${w.damage})</div>
            <div class="loadout-chip">갑옷: <strong>${a.name}</strong></div>
            <div class="loadout-chip">해상도: <strong>${res.label}</strong></div>
        `;
        renderResolutionOptions();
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
            for (const key of ['gun', 'sword', 'bomb']) {
                const w = WEAPONS[key];
                const isDisabled = Boolean(w.disabled);
                const selected = !isDisabled && loadout.weapon === w.id;
                const card = document.createElement('div');
                card.className = `item-card ${selected ? 'selected' : ''} ${isDisabled ? 'disabled' : ''}`;
                card.innerHTML = `
                    <div>
                        <div class="item-title">${w.name}${isDisabled ? ' (비활성화)' : ' (기본)'}</div>
                        <div class="item-desc">${w.desc}</div>
                    </div>
                    <button class="btn ${selected ? '' : 'secondary'}" type="button" ${isDisabled ? 'disabled' : ''}>
                        ${isDisabled ? '비활성화됨' : (selected ? '장착 중' : '장착하기')}
                    </button>
                `;
                if (!isDisabled) {
                    card.querySelector('button').addEventListener('click', () => {
                        loadout.weapon = w.id;
                        renderFactory();
                    });
                }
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
        if (mode !== 'battle') {
            debugCanvas.classList.add('hidden');
            reloadWarningTimer = 0;
            reloadWarningEl.classList.add('hidden');
        }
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
            } else if (st.ammo <= 0) {
                pills.push(`<span class="pill warn">탄약 0/${WEAPONS.gun.maxAmmo} (장전 필요)</span>`);
            } else {
                pills.push(`<span class="pill">탄약 ${st.ammo}/${WEAPONS.gun.maxAmmo}</span>`);
            }
        } else if (st.weapon === 'sword' && st.guarding) {
            pills.push('<span class="pill accent">방어 중</span>');
        }

        pills.push(`<span class="pill">${a.name}</span>`);

        if (st.armor === 'camo') {
            if (st.camoActive) {
                pills.push(`<span class="pill camo-ok">위장 ${st.camoTimer.toFixed(1)}s</span>`);
            } else if (st.camoCooldown > 0) {
                pills.push(`<span class="pill">위장 쿨 ${Math.ceil(st.camoCooldown)}s</span>`);
            } else {
                pills.push('<span class="pill camo-ok">M 위장 준비</span>');
            }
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
        const wallCell = stage.wallCellSize || stage.cellSize;
        const cellW = (wallCell / stage.width) * minimapW;
        const cellH = (wallCell / stage.depth) * minimapH;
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

    function updateUnitOverlay(pc, tag, unit, cameraComp, labelPrefix) {
        if (!unit || unit.state.hp <= 0) {
            tag.el.classList.add('hidden');
            return;
        }
        const st = unit.state;
        tag.el.classList.remove('hidden');

        const entityPos = unit.entity.getLocalPosition();
        const tagWorldY = st.visualHeight ? st.visualHeight * 1.06 : stage.wallHeight * 1.38;
        const screen = projectToScreen(pc, cameraComp, entityPos.x, tagWorldY, entityPos.z);
        const minTop = 64;
        const maxTop = (worldOverlay.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 1200)) - 30;
        tag.el.style.left = `${screen.x}px`;
        tag.el.style.top = `${Math.max(minTop, Math.min(maxTop, screen.y))}px`;
        const hpWidth = `${Math.max(0, (st.hp / st.maxHp) * 100)}%`;
        if (tag.lastHpWidth !== hpWidth) {
            tag.lastHpWidth = hpWidth;
            tag.hpFill.style.width = hpWidth;
        }

        const suffix = st.guarding ? ' (방어)' : '';
        const labelText = `${labelPrefix} ${st.hp}${suffix}`;
        if (tag.lastLabelText !== labelText) {
            tag.lastLabelText = labelText;
            tag.labelEl.textContent = labelText;
        }
    }

    function renderAIDebug(pc, cameraComp, player, enemy, aiDebug) {
        const shouldShow = Boolean(aiDebug && enemy && enemy.state.hp > 0);
        debugCanvas.classList.toggle('hidden', !shouldShow);
        if (!shouldShow) return;

        const w = debugCanvas.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1280);
        const h = debugCanvas.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 720);
        if (debugCanvas.width !== w || debugCanvas.height !== h) {
            debugCanvas.width = w;
            debugCanvas.height = h;
        }
        debugCtx.clearRect(0, 0, w, h);

        const es = enemy.state;
        const ps = player.state;
        const eScreen = projectToScreen(pc, cameraComp, es.x, stage.cellSize * 0.6, es.z);
        const ex = eScreen.x;
        const ey = eScreen.y;

        const pScreen = projectToScreen(pc, cameraComp, ps.x, stage.cellSize * 0.6, ps.z);
        const px = pScreen.x;
        const py = pScreen.y;

        // 1) LOS line
        debugCtx.save();
        debugCtx.lineWidth = 2;
        debugCtx.setLineDash(aiDebug.losClear ? [] : [6, 5]);
        debugCtx.strokeStyle = aiDebug.losClear ? 'rgba(90, 255, 140, 0.7)' : 'rgba(255, 90, 90, 0.85)';
        debugCtx.beginPath();
        debugCtx.moveTo(ex, ey);
        debugCtx.lineTo(px, py);
        debugCtx.stroke();
        debugCtx.setLineDash([]);

        // 2) Corner detour waypoints + Target Anchor marker
        if (aiDebug.waypoints && aiDebug.waypoints.length > 0) {
            debugCtx.strokeStyle = '#5effd8';
            debugCtx.lineWidth = 2;
            debugCtx.setLineDash([4, 4]);
            debugCtx.beginPath();
            debugCtx.moveTo(ex, ey);
            const wpScreens = [];
            for (const wp of aiDebug.waypoints) {
                const ws = projectToScreen(pc, cameraComp, wp.x, 0.1, wp.z);
                wpScreens.push(ws);
                debugCtx.lineTo(ws.x, ws.y);
            }
            if (aiDebug.anchor) {
                const aScreen = projectToScreen(pc, cameraComp, aiDebug.anchor.x, 0.1, aiDebug.anchor.z);
                debugCtx.lineTo(aScreen.x, aScreen.y);
            }
            debugCtx.stroke();
            debugCtx.setLineDash([]);

            debugCtx.fillStyle = '#5effd8';
            for (const ws of wpScreens) {
                debugCtx.beginPath();
                debugCtx.arc(ws.x, ws.y, 4.5, 0, Math.PI * 2);
                debugCtx.fill();
            }
        }

        if (aiDebug.anchor) {
            const aScreen = projectToScreen(pc, cameraComp, aiDebug.anchor.x, 0.1, aiDebug.anchor.z);
            debugCtx.strokeStyle = '#ffdf5e';
            debugCtx.fillStyle = 'rgba(255, 223, 94, 0.25)';
            debugCtx.lineWidth = 2;
            debugCtx.beginPath();
            debugCtx.arc(aScreen.x, aScreen.y, 11, 0, Math.PI * 2);
            debugCtx.fill();
            debugCtx.stroke();

            if (!aiDebug.waypoints || aiDebug.waypoints.length === 0) {
                debugCtx.beginPath();
                debugCtx.moveTo(ex, ey);
                debugCtx.lineTo(aScreen.x, aScreen.y);
                debugCtx.stroke();
            }
        }

        // 3) Delayed Aim Point crosshair
        if (aiDebug.aimPoint) {
            const mScreen = projectToScreen(pc, cameraComp, aiDebug.aimPoint.x, 0.2, aiDebug.aimPoint.z);
            debugCtx.strokeStyle = '#ff8c3a';
            debugCtx.lineWidth = 2;
            debugCtx.beginPath();
            debugCtx.moveTo(mScreen.x - 8, mScreen.y);
            debugCtx.lineTo(mScreen.x + 8, mScreen.y);
            debugCtx.moveTo(mScreen.x, mScreen.y - 8);
            debugCtx.lineTo(mScreen.x, mScreen.y + 8);
            debugCtx.stroke();
        }

        // 4) Move / Dodge / Separation vectors
        const drawVec = (vec, color, scaleDist) => {
            if (!vec || (Math.abs(vec[0]) < 1e-3 && Math.abs(vec[1]) < 1e-3)) return;
            const tip = projectToScreen(pc, cameraComp, es.x + vec[0] * scaleDist, stage.cellSize * 0.6, es.z + vec[1] * scaleDist);
            debugCtx.strokeStyle = color;
            debugCtx.lineWidth = 3;
            debugCtx.beginPath();
            debugCtx.moveTo(ex, ey);
            debugCtx.lineTo(tip.x, tip.y);
            debugCtx.stroke();
        };
        drawVec(aiDebug.moveVec, '#39e6ff', stage.cellSize * 2.2);
        drawVec(aiDebug.dodgeVec, '#ffe640', stage.cellSize * 2.2);
        drawVec(aiDebug.sepVec, '#ff5cf4', stage.cellSize * 2.0);

        // 5) State & Role badge
        const badgeText = `${aiDebug.state} | ${aiDebug.role}${aiDebug.hasAttackToken ? ' [TOKEN]' : ''}`;
        debugCtx.font = 'bold 12px monospace';
        const textW = debugCtx.measureText(badgeText).width;
        debugCtx.fillStyle = 'rgba(10, 22, 34, 0.85)';
        debugCtx.fillRect(ex - textW * 0.5 - 6, ey + 26, textW + 12, 20);
        debugCtx.fillStyle = '#9dffb8';
        debugCtx.fillText(badgeText, ex - textW * 0.5, ey + 40);
        debugCtx.restore();
    }

    function updateBattleHUD(pc, dt, cameraComp, player, enemy, fpsText, aiDebug = null, heartState = null) {
        const ps = player.state;

        const nextPHp = `${ps.hp} / ${ps.maxHp}`;
        if (lastPHpText !== nextPHp) {
            lastPHpText = nextPHp;
            pHpText.textContent = nextPHp;
        }
        const nextPWidth = `${Math.max(0, (ps.hp / ps.maxHp) * 100)}%`;
        if (lastPHpWidth !== nextPWidth) {
            lastPHpWidth = nextPWidth;
            pHpFill.style.width = nextPWidth;
        }
        const nextPMeta = formatUnitPills(ps);
        if (lastPMetaHtml !== nextPMeta) {
            lastPMetaHtml = nextPMeta;
            pMetaEl.innerHTML = nextPMeta;
        }

        const hasEnemy = Boolean(enemy);
        if (lastEnemyCardHidden !== !hasEnemy) {
            lastEnemyCardHidden = !hasEnemy;
            enemyCard.classList.toggle('hidden', !hasEnemy);
        }
        if (lastEnemyLegendHidden !== !hasEnemy) {
            lastEnemyLegendHidden = !hasEnemy;
            enemyLegendEl.classList.toggle('hidden', !hasEnemy);
        }
        if (hasEnemy) {
            const es = enemy.state;
            const nextEHp = `${es.hp} / ${es.maxHp}`;
            if (lastEHpText !== nextEHp) {
                lastEHpText = nextEHp;
                eHpText.textContent = nextEHp;
            }
            const nextEWidth = `${Math.max(0, (es.hp / es.maxHp) * 100)}%`;
            if (lastEHpWidth !== nextEWidth) {
                lastEHpWidth = nextEWidth;
                eHpFill.style.width = nextEWidth;
            }
            const nextEMeta = formatUnitPills(es);
            if (lastEMetaHtml !== nextEMeta) {
                lastEMetaHtml = nextEMeta;
                eMetaEl.innerHTML = nextEMeta;
            }
        }

        if (fpsText && lastFpsText !== fpsText) {
            lastFpsText = fpsText;
            perfEl.textContent = fpsText;
        }

        // Render minimap: static terrain/walls + heart + player blue dot + enemy red dot
        minimapCtx.drawImage(minimapBase, 0, 0);
        const hasHeart = Boolean(heartState && heartState.active);
        if (lastHeartLegendHidden !== !hasHeart) {
            lastHeartLegendHidden = !hasHeart;
            heartLegendEl.classList.toggle('hidden', !hasHeart);
        }
        if (hasHeart) {
            const hx = (heartState.x / stage.width + 0.5) * minimapW;
            const hy = (heartState.z / stage.depth + 0.5) * minimapH;
            minimapCtx.fillStyle = '#ff4fa3';
            minimapCtx.strokeStyle = '#ffffff';
            minimapCtx.lineWidth = 1.5;
            minimapCtx.beginPath();
            minimapCtx.arc(hx, hy, 4.0, 0, Math.PI * 2);
            minimapCtx.fill();
            minimapCtx.stroke();
            const hTxt = `하트 ${Math.max(1, Math.ceil(heartState.lifeRemaining))}s`;
            if (lastHeartStatus !== hTxt) {
                lastHeartStatus = hTxt;
                heartStatusEl.textContent = hTxt;
            }
        } else if (heartState) {
            const hTxt = `다음 하트 ${Math.max(1, Math.ceil(heartState.nextSpawnIn))}s`;
            if (lastHeartStatus !== hTxt) {
                lastHeartStatus = hTxt;
                heartStatusEl.textContent = hTxt;
            }
        }
        if (hasEnemy) drawMinimapDot(enemy, '#ff3b3b');
        drawMinimapDot(player, '#2699ff');

        updateUnitOverlay(pc, playerTag, player, cameraComp, '나');
        updateUnitOverlay(pc, enemyTag, enemy, cameraComp, '적');
        renderAIDebug(pc, cameraComp, player, enemy, aiDebug);

        if (ps.reloadTimer > 0 || ps.ammo > 0) {
            reloadWarningTimer = 0;
            reloadWarningEl.classList.add('hidden');
        } else if (reloadWarningTimer > 0) {
            reloadWarningTimer = Math.max(0, reloadWarningTimer - dt);
            reloadWarningEl.classList.toggle('hidden', reloadWarningTimer <= 0);
        }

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
        reloadWarningTimer = 0;
        reloadWarningEl.classList.add('hidden');
    }

    function triggerReloadWarning() {
        reloadWarningTimer = 1.5;
        reloadWarningEl.classList.remove('hidden');
    }

    // Bind UI buttons
    document.getElementById('start-game-btn').addEventListener('click', () => callbacks.onStartGame());
    document.getElementById('open-factory-btn').addEventListener('click', () => setScreen('factory'));
    document.getElementById('factory-back-btn').addEventListener('click', () => setScreen('menu'));
    document.getElementById('factory-start-btn').addEventListener('click', () => callbacks.onStartGame());
    document.getElementById('factory-reset-btn').addEventListener('click', () => {
        loadout.weapon = 'gun';
        loadout.armor = 'none';
        renderFactory();
    });
    document.getElementById('regen-btn').addEventListener('click', () => callbacks.onRegenerateWalls());
    document.getElementById('to-menu-btn').addEventListener('click', () => callbacks.onBackToMenu());
    document.getElementById('retry-btn').addEventListener('click', () => callbacks.onStartGame());
    document.getElementById('result-factory-btn').addEventListener('click', () => setScreen('factory'));
    document.getElementById('result-menu-btn').addEventListener('click', () => setScreen('menu'));
    qualityBtn.addEventListener('click', () => callbacks.onToggleQuality());
    debugBtn.addEventListener('click', () => callbacks.onToggleDebug());

    renderLoadoutSummary();

    return {
        setScreen,
        showResult,
        spawnFloatingPopup,
        triggerReloadWarning,
        resizeMinimap,
        renderLoadoutSummary,
        updateMinimapWalls,
        updateBattleHUD,
        clearPopups,
        setQualityLabel: (highQuality) => {
            qualityBtn.textContent = highQuality ? '품질: 고사양' : '품질: 저사양';
        },
        setDebugLabel: (enabled) => {
            debugBtn.textContent = enabled ? '디버그: ON (V)' : '디버그: OFF (V)';
        },
        setEngineStatus: (text, isError = false) => {
            if (!engineStatusEl) return;
            engineStatusEl.textContent = text;
            engineStatusEl.classList.toggle('error', isError);
        }
    };
}
