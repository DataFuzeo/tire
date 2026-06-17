import Navbar from "./Navbar";
import Footer from "./Footer";
import { AnimatedOutlet } from "./AnimatedOutlet";

export default function PublicLayout() {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <Navbar />
      <main className="flex-1">
        <AnimatedOutlet />
      </main>
      <Footer />
    </div>
  );
}
