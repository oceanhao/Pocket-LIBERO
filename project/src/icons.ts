import {
  Activity, Aperture, ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, Box, Braces,
  Camera, ChartNoAxesCombined, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronsUpDown,
  CircleAlert, CircleHelp, Clock, Copy, Crosshair, Cpu, Dices, Download, Expand, ExternalLink,
  FileCheck2, FileDown, FileUp, Fingerprint, Focus, Gauge, Github, Globe, Grip, Hand, HardDriveUpload,
  ImageDown, Info, Languages, Layers, LayoutGrid, Link2, ListFilter, LoaderCircle, Lock,
  Maximize, Minimize, Mouse, Move3d, Orbit, Package, PanelRight, Pause, Play, RefreshCcw,
  Repeat2, RotateCcw, Scan, ScanEye, Settings2, Share2, Shuffle, SlidersHorizontal, Sparkles,
  Square, StepForward, Timer, Upload, Video, View, X, Zap, createElement
} from 'lucide'

const library={
  Activity,Aperture,ArrowLeft,ArrowRight,ArrowUpRight,BookOpen,Box,Braces,
  Camera,ChartNoAxesCombined,Check,ChevronDown,ChevronLeft,ChevronRight,ChevronsUpDown,
  CircleAlert,CircleHelp,Clock,Copy,Crosshair,Cpu,Dices,Download,Expand,ExternalLink,
  FileCheck2,FileDown,FileUp,Fingerprint,Focus,Gauge,Github,Globe,Grip,Hand,HardDriveUpload,
  ImageDown,Info,Languages,Layers,LayoutGrid,Link2,ListFilter,LoaderCircle,Lock,
  Maximize,Minimize,Mouse,Move3d,Orbit,Package,PanelRight,Pause,Play,RefreshCcw,
  Repeat2,RotateCcw,Scan,ScanEye,Settings2,Share2,Shuffle,SlidersHorizontal,Sparkles,
  Square,StepForward,Timer,Upload,Video,View,X,Zap
}
const cache=new Map<string,string>()
export function icon(name:keyof typeof library,size=18){
  const id=name+size
  if(!cache.has(id)){
    const svg=createElement(library[name])
    svg.setAttribute('height',String(size));svg.setAttribute('width',String(size))
    svg.setAttribute('aria-hidden','true')
    cache.set(id,svg.outerHTML)
  }
  return cache.get(id)!
}
