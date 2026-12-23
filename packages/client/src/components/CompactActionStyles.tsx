/** Existing compact action geometry, shared by Android and web compact layouts. */
export function CompactActionStyles() {
  return (
    <style>{`
          .compact-action-bar {
            position: relative;
            z-index: 70;
            width: 100%;
            height: 100%;
            min-width: 0;
            display: grid;
            grid-template-columns:
              repeat(3, minmax(82px, 1fr))
              76px
              42px
              minmax(112px, 1.35fr)
              42px;
            align-items: stretch;
            gap: 6px;
            padding: 6px;
            box-sizing: border-box;
            border: 1px solid rgba(255,255,255,0.09);
            border-radius: 9px;
            background: linear-gradient(180deg, rgba(24,24,27,0.99) 0%, rgba(9,10,12,0.99) 100%);
            box-shadow: 0 -8px 24px rgba(0,0,0,0.24);
          }
          .compact-action-bar[data-variant="webCompact"] {
            grid-template-columns:
              minmax(58px, 0.8fr)
              minmax(74px, 1fr)
              minmax(74px, 1fr)
              72px;
            gap: 4px;
            padding: 5px;
          }
          .compact-raise-field {
            position: relative;
            min-width: 0;
          }
          .compact-raise-input {
            width: 100%;
            height: 100%;
            min-height: 44px;
            padding: 5px 6px;
            box-sizing: border-box;
            border: 1px solid rgba(255,255,255,0.2);
            border-radius: 7px;
            background: #f4f4f4;
            color: #111;
            font-family: inherit;
            font-size: 13px;
            font-weight: 800;
            text-align: center;
          }
          button.compact-raise-input {
            cursor: pointer;
          }
          .compact-raise-input:disabled {
            background: #aeb3ba;
            opacity: 0.58;
          }
          .compact-raise-presets {
            position: absolute;
            left: 50%;
            bottom: calc(100% + 8px);
            z-index: 90;
            width: min(304px, calc(100vw - 24px));
            display: grid;
            grid-template-columns: repeat(4, minmax(0, 1fr));
            gap: 5px;
            padding: 7px;
            box-sizing: border-box;
            transform: translateX(-50%);
            border: 1px solid rgba(255,255,255,0.14);
            border-radius: 9px;
            background: rgba(12,13,16,0.98);
            box-shadow: 0 12px 28px rgba(0,0,0,0.46);
          }
          .compact-raise-presets[data-android="true"] {
            width: min(360px, calc(100vw - 24px));
            grid-template-columns: repeat(5, minmax(0, 1fr));
          }
          .compact-raise-presets button {
            min-height: 36px;
            padding: 5px;
          }
          .compact-adjust-button {
            min-width: 42px;
            min-height: 44px;
            padding: 0;
            border: 1px solid rgba(255,255,255,0.14);
            border-radius: 8px;
            background: linear-gradient(180deg, #343941 0%, #1b1e23 100%);
            color: #fff;
            font-family: inherit;
            font-size: 22px;
            font-weight: 800;
          }
          .compact-adjust-button:disabled {
            opacity: 0.45;
          }
          .compact-preset-dock {
            position: absolute;
            left: 6px;
            bottom: calc(100% + 5px);
            z-index: 92;
            display: grid;
            grid-template-columns: repeat(3, minmax(58px, 1fr));
            gap: 5px;
            padding: 5px;
            border: 1px solid rgba(255,255,255,0.13);
            border-radius: 8px;
            background: linear-gradient(180deg, rgba(24,26,30,0.98) 0%, rgba(10,11,13,0.98) 100%);
            box-shadow: 0 8px 20px rgba(0,0,0,0.4);
          }
          .compact-preset-dock button {
            min-height: 30px !important;
            padding: 4px 9px !important;
            white-space: nowrap;
          }
          .compact-slider-shell {
            position: relative;
            width: 100%;
            max-width: 220px;
            min-width: 0;
            height: 44px;
            display: flex;
            align-items: center;
            justify-self: center;
            transform: translateY(5px);
          }
          .compact-raise-slider {
            -webkit-appearance: none;
            appearance: none;
            width: 100%;
            min-width: 0;
            height: 44px;
            margin: 0;
            padding: 0;
            align-self: center;
            background: transparent;
            accent-color: #cf2d20;
          }
          .compact-raise-slider::-webkit-slider-runnable-track {
            height: 10px;
            border: 1px solid rgba(255,255,255,0.2);
            border-radius: 999px;
            background: linear-gradient(180deg, #4b515b 0%, #25292f 100%);
            box-shadow: inset 0 1px 3px rgba(0,0,0,0.55);
          }
          .compact-raise-slider::-webkit-slider-thumb {
            -webkit-appearance: none;
            appearance: none;
            width: 28px;
            height: 28px;
            margin-top: -10px;
            border: 2px solid #f5d0cc;
            border-radius: 50%;
            background: linear-gradient(180deg, #df3b2d 0%, #8e1d15 100%);
            box-shadow: 0 3px 8px rgba(0,0,0,0.48);
          }
          .compact-slider-scale {
            position: absolute;
            left: 14px;
            right: 14px;
            top: 50%;
            z-index: 3;
            display: flex;
            justify-content: space-between;
            pointer-events: none;
            transform: translateY(-50%);
          }
          .compact-slider-scale > span {
            width: 2px;
            height: 6px;
            border-radius: 999px;
            background: rgba(255,255,255,0.42);
            box-shadow: 0 1px 1px rgba(0,0,0,0.45);
          }
        `}</style>
  )
}
