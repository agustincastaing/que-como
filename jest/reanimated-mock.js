// A minimal react-native-reanimated for the render tests (jest-expo has no worklets runtime):
// animated components are plain views, animations jump to their target value.
const React = require("react");
const RN = require("react-native");

const chain = () => {
  const b = new Proxy(function () {}, { get: (_, k) => (k === "build" ? () => ({}) : () => b), apply: () => b });
  return b;
};
const passthrough = (C) => React.forwardRef((props, ref) => React.createElement(C, { ...props, ref, entering: undefined, exiting: undefined, layout: undefined, animatedProps: undefined }));
const sharedValue = (v) => {
  const s = { value: v };
  s.get = () => s.value;
  s.set = (n) => {
    s.value = typeof n === "function" ? n(s.value) : n;
  };
  return s;
};
const Animated = {
  View: passthrough(RN.View),
  Text: passthrough(RN.Text),
  ScrollView: passthrough(RN.ScrollView),
  Image: passthrough(RN.Image),
  createAnimatedComponent: passthrough,
};
const easing = () => (t) => t;
const api = {
  __esModule: true,
  default: Animated,
  ...Animated,
  Easing: new Proxy({}, { get: () => easing }),
  ReduceMotion: { System: "system", Always: "always", Never: "never" },
  FadeIn: chain(),
  FadeOut: chain(),
  FadeInDown: chain(),
  FadeOutUp: chain(),
  LinearTransition: chain(),
  LayoutAnimationConfig: ({ children }) => children,
  useSharedValue: (v) => React.useState(() => sharedValue(v))[0],
  makeMutable: sharedValue,
  useAnimatedStyle: (f) => f(),
  useAnimatedProps: (f) => f(),
  useDerivedValue: (f) => sharedValue(f()),
  useAnimatedScrollHandler: () => () => {},
  useAnimatedRef: () => React.useRef(null),
  useAnimatedKeyboard: () => ({ height: sharedValue(0), state: sharedValue(0) }),
  useReducedMotion: () => false,
  useFrameCallback: () => ({ setActive: () => {}, isActive: false }),
  useAnimatedReaction: () => {},
  withTiming: (v) => v,
  withSpring: (v) => v,
  withDelay: (_, v) => v,
  withSequence: (...vs) => vs[vs.length - 1],
  withRepeat: (v) => v,
  cancelAnimation: () => {},
  interpolate: (v) => v,
  interpolateColor: (_, __, colors) => colors[0],
  Extrapolation: { CLAMP: "clamp" },
  runOnJS: (f) => f,
  scheduleOnRN: (f, ...a) => f(...a),
};
// Any other layout animation (FadeOutDown, ZoomIn…) is a chainable no-op builder.
module.exports = new Proxy(api, { get: (t, k) => (k in t ? t[k] : typeof k === "string" && /^[A-Z]/.test(k) ? chain() : undefined) });
