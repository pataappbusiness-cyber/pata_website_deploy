/**
 * PATA Website - Lazy JavaScript
 * Loads on-demand when the reservar section approaches.
 * The waitlist form is closed (static HTML) until it moves off the old spreadsheet, so only the image carousel runs here.
 */

'use strict';

(function carousel() {
  const images = document.querySelectorAll('.reservar-carousel-image');
  if (!images.length) return;
  let current = 0;
  setInterval(function () {
    images[current].classList.remove('active');
    current = (current + 1) % images.length;
    setTimeout(function () { images[current].classList.add('active'); }, 500);
  }, 5000);
})();
