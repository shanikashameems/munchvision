"use client";

import React, { useState, useEffect } from "react";
import Navbar from "@/src/components/Navbar";
import Hero from "@/src/components/Hero";
import Dropzone from "@/src/components/Dropzone";
import CameraScanner from "@/src/components/CameraScanner";
import Dashboard from "@/src/components/Dashboard";
import { DietaryAnalysis, FoodItem } from "@/src/types/food";
import { Loader2, ArrowLeft, Trash2, Clock, X, Sparkles } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";

interface HistoryRecord {
  id: string;
  timestamp: string;
  image: string;
  data: DietaryAnalysis;
}


export default function Home() {
  const [appState, setAppState] = useState<"hero" | "dropzone" | "camera" | "scanning" | "results">("hero");
  const [analysisResult, setAnalysisResult] = useState<DietaryAnalysis | null>(null);
  const [scannedImage, setScannedImage] = useState<string | null>(null);
  
  // History and Insights sidebar state
  const [historyOpen, setHistoryOpen] = useState(false);
  const [insightsOpen, setInsightsOpen] = useState(false);
  const [history, setHistory] = useState<HistoryRecord[]>([]);

  const handleGoHome = () => {
    setAppState("hero");
    setAnalysisResult(null);
    setScannedImage(null);
    setHistoryOpen(false);
    setInsightsOpen(false);
  };

  // Load history from localStorage on client-side mount
  useEffect(() => {
    const stored = localStorage.getItem("munchvision_history");
    if (stored) {
      try {
        setHistory(JSON.parse(stored));
      } catch (err) {
        console.error("Failed to parse local history:", err);
      }
    }
  }, []);

  const handleImageSelected = (base64Image: string) => {
    setAppState("scanning");
    setScannedImage(base64Image);
    handleImageAnalysis(base64Image);
  };

  const handleImageAnalysis = async (base64Image: string) => {
    setAppState("scanning");
    try {
      const response = await fetch("/api/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image: base64Image }),
      });

      const responseData = await response.json();
      if (!response.ok) {
        throw new Error(
          typeof responseData?.error === "string"
            ? responseData.error
            : "Food scanning failed. Please try again."
        );
      }

      const payload: DietaryAnalysis = responseData;
      setAnalysisResult(payload);
      setAppState("results");

      // Save to localStorage history
      const newRecord: HistoryRecord = {
        id: Date.now().toString(),
        timestamp: new Date().toLocaleDateString(undefined, {
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit"
        }),
        image: base64Image,
        data: payload
      };
      
      const updatedHistory = [newRecord, ...history];
      setHistory(updatedHistory);
      localStorage.setItem("munchvision_history", JSON.stringify(updatedHistory));
      
    } catch (err) {
      alert("Error scanning meal. Let's give it another shot.");
      setAppState("dropzone");
    }
  };

  const handleManualItemTweak = (index: number, updatedItem: FoodItem) => {
    if (!analysisResult) return;
    
    const newItems = [...analysisResult.itemsDetected];
    newItems[index] = updatedItem;

    // Recalculate totals
    const totalCalories = newItems.reduce((acc, curr) => acc + curr.calories, 0);
    const totalProtein = newItems.reduce((acc, curr) => acc + curr.proteinGrams, 0);
    const totalCarbs = newItems.reduce((acc, curr) => acc + curr.carbsGrams, 0);
    const totalFat = newItems.reduce((acc, curr) => acc + curr.fatGrams, 0);

    const updatedAnalysis: DietaryAnalysis = {
      ...analysisResult,
      totalCalories,
      totalProtein,
      totalCarbs,
      totalFat,
      itemsDetected: newItems
    };

    setAnalysisResult(updatedAnalysis);

    // Update history record if we tweaked the current active scan
    // Find matching record based on totalCalories match or just update active session
    if (history.length > 0) {
      const updatedHistory = history.map((record, i) => {
        // If it matches the first (most recent) item and is from this session, update it
        if (i === 0 && record.image === scannedImage) {
          return { ...record, data: updatedAnalysis };
        }
        return record;
      });
      setHistory(updatedHistory);
      localStorage.setItem("munchvision_history", JSON.stringify(updatedHistory));
    }