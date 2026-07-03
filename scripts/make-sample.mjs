// Generates sample/sample-lecture.pdf — a small typed "lecture" for testing.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { mkdirSync, writeFileSync } from 'node:fs';

const doc = await PDFDocument.create();
const font = await doc.embedFont(StandardFonts.Helvetica);
const bold = await doc.embedFont(StandardFonts.HelveticaBold);

const slides = [
  ['Kernel Methods', 'Advanced Machine Learning — Lecture 3'],
  ['Motivation', 'Linear models are limited.\nMany problems are not linearly separable.\nIdea: map inputs into a higher-dimensional feature space.'],
  ['Feature Maps', 'phi: X -> H maps inputs to a Hilbert space.\nLinear decision boundaries in H can be nonlinear in X.'],
  ['The Kernel Trick', 'k(x, y) = <phi(x), phi(y)>\nCompute inner products without ever forming phi(x).\nThis is the kernel trick.'],
  ['Common Kernels', 'Linear: k(x,y) = x^T y\nPolynomial: k(x,y) = (x^T y + c)^d\nRBF: k(x,y) = exp(-||x-y||^2 / 2s^2)'],
  ["Mercer's Theorem", 'A symmetric function k is a valid kernel iff\nits Gram matrix is positive semi-definite\nfor every finite set of points.'],
  ['Kernel Ridge Regression', 'Replace x with phi(x) in ridge regression.\nSolution: alpha = (K + lambda I)^-1 y\nPrediction: f(x) = sum_i alpha_i k(x_i, x)'],
  ['Support Vector Machines', 'Maximum margin classifier.\nDual formulation depends only on inner products,\nso kernels apply directly.'],
  ['Choosing a Kernel', 'Domain knowledge matters.\nRBF is a strong default.\nHyperparameters via cross-validation.'],
  ['Computational Cost', 'Gram matrix is n x n.\nTraining is O(n^2) to O(n^3).\nApproximations: Nystrom, random features.'],
  ['Summary', 'Kernels give nonlinearity with linear-model machinery.\nValidity via Mercer.\nCost grows with dataset size.'],
  ['Next Lecture', 'Gaussian Processes:\nkernels as covariance functions.'],
];

for (const [title, body] of slides) {
  const page = doc.addPage([720, 540]);
  page.drawRectangle({ x: 0, y: 500, width: 720, height: 40, color: rgb(0.18, 0.32, 0.6) });
  page.drawText(title, { x: 40, y: 445, size: 30, font: bold, color: rgb(0.1, 0.1, 0.15) });
  let y = 380;
  for (const line of body.split('\n')) {
    page.drawText(line, { x: 40, y, size: 16, font, color: rgb(0.2, 0.2, 0.25) });
    y -= 30;
  }
  page.drawText(`${slides.findIndex(([t]) => t === title) + 1} / ${slides.length}`, {
    x: 660, y: 20, size: 11, font, color: rgb(0.5, 0.5, 0.55),
  });
}

mkdirSync('sample', { recursive: true });
writeFileSync('sample/sample-lecture.pdf', await doc.save());
console.log('Wrote sample/sample-lecture.pdf');
