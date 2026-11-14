/* 经典脚本兜底包专用替身：qrcode 只用于桌面端卡片悬停预览的二维码画布。
   手机端这段本来就被 (min-width: 901px) and (hover: hover) 挡掉，替身只要「不抛错」即可。 */
export default {
  toCanvas: function () {
    return Promise.reject(new Error('legacy build: qrcode omitted'));
  }
};
