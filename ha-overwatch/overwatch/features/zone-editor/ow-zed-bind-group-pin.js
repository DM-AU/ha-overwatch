/* HA Overwatch: zone editor, part 3 of 4. Wiring the right panel for a group and for a pin.
 * See README.md in this folder. */

/* ── Group config ── */
function zedBindGroup(selectedZone, selectedGroup) {
  // ── Group config wiring ──────────────────────────────────
  if (selectedGroup && !selectedZone) {
    let _groupOrigName = selectedGroup.name || "";
    document.getElementById("groupNameInput")?.addEventListener("input", e => {
      const clash = switchNameClash('group', selectedGroup.id, e.target.value);
      zedShowNameClash('groupNameClash', switchClashText('group', clash));
      if (clash) return; // not saved: it would share another switch (#131)
      selectedGroup.name = e.target.value;
      saveGroup(selectedGroup);
      renderZonesEditor();
      // Also update the group header name in the left panel tree immediately
      const treeHdr = document.querySelector(`.zed-group-header[data-group-id="${CSS.escape(selectedGroup.id)}"] span`);
      if (treeHdr) treeHdr.textContent = e.target.value || '(unnamed)';
    });
    document.getElementById("groupNameInput")?.addEventListener("blur", e => {
      const clash = switchNameClash('group', selectedGroup.id, e.target.value);
      if (clash && e.target.value !== selectedGroup.name) {
        showToast(`Name not changed: "${e.target.value.trim()}" would share a Home Assistant switch with ${clash}.`, 'warn');
        if (selectedGroup.name !== _groupOrigName && !switchNameClash('group', selectedGroup.id, _groupOrigName)) {
          selectedGroup.name = _groupOrigName; saveGroup(selectedGroup);
        }
        e.target.value = selectedGroup.name || '';
        zedShowNameClash('groupNameClash', switchClashText('group', switchNameClash('group', selectedGroup.id, selectedGroup.name)));
        return;
      }
      const newName = e.target.value.trim();
      if (newName === _groupOrigName.trim()) return;
      _groupOrigName = newName;
      if (newName && window.OW_Automations?.repushAll) {
        window.OW_Automations.repushAll().then(() =>
          logEvent("ok", `Automations updated for renamed group "${newName}".`, "system")
        );
      }
    });

    document.getElementById("groupColorInput")?.addEventListener("input", e => {
      selectedGroup.colorHex = e.target.value;
      saveGroup(selectedGroup);
      renderZones();
      renderZonesEditor();
    });

    document.getElementById("groupGridOrder")?.addEventListener("change", e => {
      const n = e.target.value.trim() === '' ? null : Number(e.target.value);
      if (n === null || !Number.isFinite(n)) delete selectedGroup.grid_order; else selectedGroup.grid_order = n;
      saveGroup(selectedGroup);
    });

    document.getElementById("groupArmedToggle")?.addEventListener("change", e => {
      setGroupArmed(selectedGroupId, e.target.checked);
    });

    document.querySelectorAll(".group-member-chk").forEach(chk => {
      chk.addEventListener("change", e => {
        const zid = e.target.dataset.zoneId;
        selectedGroup.zone_ids = selectedGroup.zone_ids || [];
        if (e.target.checked) {
          if (!selectedGroup.zone_ids.includes(zid)) selectedGroup.zone_ids.push(zid);
        } else {
          selectedGroup.zone_ids = selectedGroup.zone_ids.filter(id => id !== zid);
        }
        saveGroup(selectedGroup);
        renderZonesEditor();
      });
    });

    document.getElementById("deleteGroupBtn")?.addEventListener("click", () => {
      if (!confirm(`Delete group "${selectedGroup.name}"?`)) return;
      deleteGroup(selectedGroupId);
      groups = groups.filter(g => g.id !== selectedGroupId);
      selectedGroupId = null;
      renderZonesEditor();
    });
  }
}

/* ── Pin config (light, siren, camera, door) ── */
function zedBindPin() {
  // ── Pin config wiring ─────────────────────────────────────
  if (activePinId) {
    const pin = activePinType === 'light'  ? lights.find(p => p.id === activePinId)
              : activePinType === 'siren'  ? sirens.find(p => p.id === activePinId)
              : activePinType === 'door'   ? doorPins.find(p => p.id === activePinId)
              : cameraPins.find(p => p.id === activePinId);

    const savePin = () => {
      if (activePinType === 'light')  saveLight(pin);
      else if (activePinType === 'siren') saveSiren(pin);
      else if (activePinType === 'door') saveDoorPin(pin);
      else saveCameraPin(pin);
    };

    if (pin) {
      document.getElementById('pinNameInput')?.addEventListener('input', e => {
        pin.name = e.target.value; savePin();
      });

      // Door-specific: sensor + control entity autocomplete + rotation
      if (activePinType === 'door') {
        const wireEntitySearch = (inputId, resultsId, prefixes, onSelect) => {
          const inp = document.getElementById(inputId);
          const res = document.getElementById(resultsId);
          if (!inp || !res) return;
          inp.addEventListener('keydown', e => e.stopPropagation());
          inp.addEventListener('input', e => {
            e.stopPropagation();
            const q = inp.value.trim().toLowerCase();
            if (!q) { res.style.display = 'none'; return; }
            const matches = Object.keys(haStates).filter(id =>
              prefixes.some(p => id.startsWith(p)) && id.toLowerCase().includes(q)
            ).slice(0, 10);
            res.innerHTML = matches.map(id =>
              `<div class="entity-search-result" data-id="${escapeHtml(id)}" style="padding:5px 8px;cursor:pointer;font-size:var(--text-note);color:#ccc;border-bottom:1px solid rgba(255,255,255,0.05);">${escapeHtml(id)}</div>`
            ).join('') || `<div style="padding:6px 8px;color:#a9adb2;font-size:var(--text-note);">No matches</div>`;
            res.style.display = 'block';
            res.querySelectorAll('[data-id]').forEach(row => {
              row.addEventListener('mousedown', e => {
                e.preventDefault();
                inp.value = row.dataset.id;
                res.style.display = 'none';
                onSelect(row.dataset.id);
              });
            });
          });
          inp.addEventListener('blur', () => setTimeout(() => res.style.display = 'none', 150));
        };

        wireEntitySearch('pinEntityInput', 'pinEntityResults',
          ['binary_sensor.', 'sensor.'],
          val => { pin.sensor_entity = val; savePin(); renderZones(); }
        );
        // Also save on blur
        document.getElementById('pinEntityInput')?.addEventListener('blur', e => {
          pin.sensor_entity = e.target.value.trim(); savePin(); renderZones();
        });

        wireEntitySearch('pinControlEntityInput', 'pinCtrlResults',
          ['lock.', 'cover.', 'switch.', 'input_boolean.', 'button.'],
          val => { pin.control_entity = val; savePin(); renderZones(); }
        );
        document.getElementById('pinControlEntityInput')?.addEventListener('blur', e => {
          pin.control_entity = e.target.value.trim() || null; savePin(); renderZones();
        });

        // Control trigger options
        const ctlChk = document.getElementById('pinControlCountsChk');
        if (ctlChk) {
          ctlChk.addEventListener('change', e => {
            pin.control_counts_as_trigger = !!e.target.checked;
            savePin();
            renderZones();
          });
        }

        const cog = document.getElementById('pinControlTriggerCog');
        const pop = document.getElementById('pinControlTriggerPopover');
        const sel = document.getElementById('pinControlTriggerSelect');
        if (sel) {
          const v = pin.control_trigger_state;
          sel.value = (v === null || v === undefined) ? '' : String(v);
          sel.addEventListener('change', () => {
            pin.control_trigger_state = sel.value ? sel.value : null;
            savePin();
            renderZones();
          });
        }
        if (cog && pop) {
          cog.addEventListener('click', e => {
            e.stopPropagation();
            pop.style.display = (pop.style.display === 'none' || !pop.style.display) ? 'block' : 'none';
          });
          document.addEventListener('pointerdown', function _close(e) {
            if (!pop) return;
            if (pop.style.display === 'none') return;
            if (pop.contains(e.target) || cog.contains(e.target)) return;
            pop.style.display = 'none';
          }, true);
        }

        // Linked zones list (alphabetical, search, checked first)
        const zsInp = document.getElementById('pinZonesSearchInput');
        const zsList = document.getElementById('pinZonesList');
        function _zoneLabel(z) { return String((z?.name || z?.id || '')).trim(); }
        function renderLinkedZonesList() {
          if (!zsList) return;
          const q = String(zsInp?.value || '').trim().toLowerCase();
          const beforeScroll = zsList.scrollTop;
          const linked = new Set(doorPinZoneIds(pin));
          const items = [...zones].map(z => ({
            z,
            id: z.id,
            name: _zoneLabel(z),
            checked: linked.has(z.id),
          }))
          .filter(x => !q || x.id.toLowerCase().includes(q) || x.name.toLowerCase().includes(q))
          .sort((a,b) => {
            if (a.checked !== b.checked) return a.checked ? -1 : 1;
            return a.name.localeCompare(b.name);
          });

          zsList.innerHTML = items.map(x => {
            const floor = floors.find(f => f.id === x.z.floor_id)?.name || '';
            const floorTag = floor ? `<span style="font-size:var(--text-note);color:#a9adb2;margin-left:6px;">${escapeHtml(floor)}</span>` : '';
            return `<label style="display:flex;align-items:center;gap:8px;padding:4px 0;font-size:var(--text-small);color:${x.checked ? '#ddd' : '#aaa'};">
              <input type="checkbox" class="pinZoneLinkChk" data-zone-id="${escapeHtml(x.id)}" ${x.checked ? 'checked' : ''} style="accent-color:#0096ff;">
              <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1;">${escapeHtml(x.name)}</span>${floorTag}
            </label>`;
          }).join('') || `<div style="padding:6px 2px;color:#a9adb2;font-size:var(--text-small);">No matches</div>`;

          zsList.scrollTop = beforeScroll;

          zsList.querySelectorAll('.pinZoneLinkChk').forEach(chk => {
            chk.addEventListener('change', () => {
              const zid = chk.dataset.zoneId;
              const current = new Set(doorPinZoneIds(pin));
              if (chk.checked) current.add(zid); else current.delete(zid);

              // Keep legacy zone_id stable when possible (compat for any remaining code reading zone_id)
              const primary = (pin.zone_id && current.has(pin.zone_id)) ? pin.zone_id : (Array.from(current)[0] || null);
              let rest = Array.from(current).filter(id => id && id !== primary);
              rest.sort((a,b) => _zoneLabel(zones.find(z=>z.id===a)).localeCompare(_zoneLabel(zones.find(z=>z.id===b))));

              let next = primary ? [primary, ...rest] : rest;
              if (!next.length) {
                const fallback = pin.zone_id || zones[0]?.id || null;
                if (fallback) next = [fallback];
              }

              pin.zone_ids = next;
              pin.zone_id  = next[0];
              savePin();
              renderZones();
              renderLinkedZonesList();
            });
          });
        }

        zsInp?.addEventListener('input', () => renderLinkedZonesList());
        renderLinkedZonesList();


        const rotEl  = document.getElementById('pinRotationInput');
        const rotVal = document.getElementById('pinRotationVal');
        if (rotEl) {
          rotEl.addEventListener('input', e => {
            e.stopPropagation();
            pin.rotation = Number(e.target.value);
            if (rotVal) rotVal.textContent = pin.rotation + '°';
            renderZones();
          });
          rotEl.addEventListener('change', () => savePin());
        }

        // Door type — single / double / sliding / roller
        document.getElementById('doorTypeSingle')?.addEventListener('click', () => {
          pin.doorType = 'single'; savePin(); renderZones(); renderZonesEditor();
        });
        document.getElementById('doorTypeDouble')?.addEventListener('click', () => {
          pin.doorType = 'double'; savePin(); renderZones(); renderZonesEditor();
        });
        document.getElementById('doorTypeSliding')?.addEventListener('click', () => {
          pin.doorType = 'sliding'; savePin(); renderZones(); renderZonesEditor();
        });
        document.getElementById('doorTypeRoller')?.addEventListener('click', () => {
          pin.doorType = 'roller'; savePin(); renderZones(); renderZonesEditor();
        });
        // Hinge side — left / right
        document.getElementById('doorHandLeft')?.addEventListener('click', () => {
          pin.doorHand = 'left'; savePin(); renderZones(); renderZonesEditor();
        });
        document.getElementById('doorHandRight')?.addEventListener('click', () => {
          pin.doorHand = 'right'; savePin(); renderZones(); renderZonesEditor();
        });
        // Width slider
        const sizeWEl = document.getElementById('pinSizeWInput');
        const sizeWVal = document.getElementById('pinSizeWVal');
        if (sizeWEl) {
          sizeWEl.addEventListener('input', e => {
            e.stopPropagation();
            pin.sizeW = Number(e.target.value);
            if (sizeWVal) sizeWVal.textContent = pin.sizeW;
            renderZones();
          });
          sizeWEl.addEventListener('change', () => savePin());
        }
        // Depth slider
        const sizeDEl = document.getElementById('pinSizeDInput');
        const sizeDVal = document.getElementById('pinSizeDVal');
        if (sizeDEl) {
          sizeDEl.addEventListener('input', e => {
            e.stopPropagation();
            pin.sizeH = Number(e.target.value);
            if (sizeDVal) sizeDVal.textContent = pin.sizeH;
            renderZones();
          });
          sizeDEl.addEventListener('change', () => savePin());
        }
        const auraEl  = document.getElementById('pinAuraRadInput');
        const auraVal = document.getElementById('pinAuraRadVal');
        if (auraEl) {
          auraEl.addEventListener('input', e => {
            e.stopPropagation();
            pin.auraRadius = Number(e.target.value);
            if (auraVal) auraVal.textContent = pin.auraRadius;
            renderZones();
          });
          auraEl.addEventListener('change', () => savePin());
        }
      }
      document.getElementById('pinEntityInput')?.addEventListener('keydown', e => e.stopPropagation());
      document.getElementById('pinEntityInput')?.addEventListener('input',   e => e.stopPropagation());
      document.getElementById('pinEntityInput')?.addEventListener('blur', e => {
        pin.entity_id = e.target.value.trim(); savePin(); renderZones();
      });

      // Radius slider — live preview, save on pointerup
      const radiusEl = document.getElementById('pinRadiusInput');
      const radiusVal = document.getElementById('pinRadiusVal');
      if (radiusEl) {
        radiusEl.addEventListener('input', e => {
          pin.radius = Number(e.target.value);
          if (radiusVal) radiusVal.textContent = pin.radius;
          renderZones(); // live preview
        });
        radiusEl.addEventListener('change', () => saveLight(pin));
      }

      // Direction slider — -1 means no direction (omnidirectional)
      const dirEl  = document.getElementById('pinDirectionInput');
      const dirVal = document.getElementById('pinDirVal');
      if (dirEl) {
        dirEl.addEventListener('input', e => {
          const v = Number(e.target.value);
          pin.direction = v < 0 ? null : v;
          if (dirVal) dirVal.textContent = v < 0 ? 'none' : v + '°';
          // Show/hide spread row dynamically
          const spreadRow = document.getElementById('pinSpreadRow');
          if (spreadRow) spreadRow.style.display = v < 0 ? 'none' : 'flex';
          renderZones(); // live preview
        });
        dirEl.addEventListener('change', () => savePin());
      }

      // Spread slider
      const spreadEl  = document.getElementById('pinSpreadInput');
      const spreadVal = document.getElementById('pinSpreadVal');
      if (spreadEl) {
        spreadEl.addEventListener('input', e => {
          pin.spread = Number(e.target.value);
          if (spreadVal) spreadVal.textContent = pin.spread + '°';
          renderZones();
        });
        spreadEl.addEventListener('change', () => savePin());
      }

      // Tap action buttons (lights only)
      document.getElementById('pinTapThis')?.addEventListener('click', () => {
        pin.tapAll = false; pin.tapZone = false; savePin(); renderZonesEditor();
      });
      document.getElementById('pinTapAll')?.addEventListener('click', () => {
        pin.tapAll = true; pin.tapZone = false; savePin(); renderZonesEditor();
      });
      // Siren-specific tap actions
      document.getElementById('pinTapZone')?.addEventListener('click', () => {
        pin.tapZone = true; pin.tapAll = false; savePin(); renderZonesEditor();
      });
      document.getElementById('pinTapAllSirens')?.addEventListener('click', () => {
        pin.tapAll = true; pin.tapZone = false; savePin(); renderZonesEditor();
      });

      // Siren radius slider
      const sirenRadiusEl  = document.getElementById('pinRadiusInput');
      const sirenRadiusVal = document.getElementById('pinRadiusVal');
      if (sirenRadiusEl && activePinType === 'siren') {
        sirenRadiusEl.addEventListener('input', e => {
          pin.radius = Number(e.target.value);
          if (sirenRadiusVal) sirenRadiusVal.textContent = pin.radius;
          renderZones();
        });
        sirenRadiusEl.addEventListener('change', () => savePin());
      }

      document.getElementById('pinDoneBtn')?.addEventListener('click', () => {
        activePinId = null; activePinType = null;
        renderZones(); renderZonesEditor();
      });
      document.getElementById('pinDeleteBtn')?.addEventListener('click', () => {
        if (!confirm(`Delete this ${activePinType}?`)) return;
        if (activePinType === 'light') deleteLight(activePinId);
        else if (activePinType === 'siren') deleteSiren(activePinId);
        else if (activePinType === 'door') deleteDoorPin(activePinId);
        else deleteCameraPin(activePinId);
        activePinId = null; activePinType = null;
        renderZones(); renderZonesEditor();
      });
    }
  }
}
